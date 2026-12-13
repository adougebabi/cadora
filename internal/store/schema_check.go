package store

import (
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"sync"
)

// An empty column denotes the table itself. Values record the migration
// introducing each name in the reference schema, or zero for the live DB.
type schemaKey struct{ table, column string }
type schema map[schemaKey]int

func readSchema(db *sql.DB) (schema, error) {
	rows, err := db.Query(`SELECT lower(t.name), lower(c.name)
		FROM main.sqlite_schema AS t JOIN pragma_table_xinfo(t.name, 'main') AS c
		WHERE t.type = 'table' AND t.name NOT GLOB 'sqlite_*'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	got := make(schema)
	for rows.Next() {
		var k schemaKey
		if err := rows.Scan(&k.table, &k.column); err != nil {
			return nil, err
		}
		got[schemaKey{table: k.table}] = 0
		got[k] = 0
	}
	return got, rows.Err()
}

// Replay the embedded SQL once per process on an empty, isolated database.
// Keep each version so pending migrations need not be present on older databases.
var expectedSchemas = sync.OnceValues(func() ([]schema, error) {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	versions := make([]schema, len(migrations)+1)
	for i, migration := range migrations {
		if _, err := db.Exec(migration); err != nil {
			return nil, fmt.Errorf("apply reference migration v%d: %w", i+1, err)
		}
		current, err := readSchema(db)
		if err != nil {
			return nil, err
		}
		for key := range current {
			current[key] = versions[i][key]
			if current[key] == 0 {
				current[key] = i + 1
			}
		}
		versions[i+1] = current
	}
	return versions, nil
})

// checkSchema reports tables and columns that version should have but db lacks.
// skip (optional) excludes objects a pending migration restores.
func checkSchema(db *sql.DB, version int, skip func(schemaKey) bool) error {
	expected, err := expectedSchemas()
	if err != nil {
		return fmt.Errorf("cannot build expected database schema: %w", err)
	}
	actual, err := readSchema(db)
	if err != nil {
		return fmt.Errorf("database schema probe failed: cannot read tables and columns: %w", err)
	}
	// The first v36 and message-only v37 releases can lack exactly the
	// objects repairV37Schema restores. Still report the full diagnostic
	// if any other drift is present.
	repairable := version == 36 || version == 37
	var missing []string
	for key, introduced := range expected[version] {
		if _, ok := actual[key]; ok || skip != nil && skip(key) {
			continue
		}
		switch {
		case key.table == "task_waits":
			_, tableExists := actual[schemaKey{table: key.table}]
			repairable = repairable && !tableExists
		case key.table == "projects" && introduced == 36 && strings.HasPrefix(key.column, "hotfix_"):
		default:
			repairable = false
		}
		item := "table " + key.table
		if key.column != "" {
			if _, ok := actual[schemaKey{table: key.table}]; !ok {
				continue // Report a missing table once.
			}
			item = "column " + key.table + "." + key.column
		}
		file := "schema.sql"
		if introduced > 1 {
			file = fmt.Sprintf("schema_v%d.sql", introduced)
		}
		missing = append(missing, fmt.Sprintf("%s (apply missing DDL from v%d internal/store/%s)", item, introduced, file))
	}
	if len(missing) > 0 && !repairable {
		sort.Strings(missing)
		return fmt.Errorf("database schema mismatch at v%d: missing %s", version, strings.Join(missing, "; "))
	}
	return nil
}
