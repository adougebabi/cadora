package store

import (
	"context"
	"database/sql"
	"errors"
)

// DBReader labels a read and its follow-up queries. Each query returns its own
// connection, so a multi-query view keeps the same pool boundaries as before.
type DBReader struct {
	*Store
	ctx   context.Context
	trace dbTrace
}

func (s *Store) ReadDB(ctx context.Context, operation, resource string) DBReader {
	return DBReader{s, ctx, s.dbTrace(operation, "", resource)}
}

type dbRows interface {
	Next() bool
	Scan(...any) error
	Err() error
	Close() error
}

type dbReadRows struct {
	*sql.Rows
	close func(error)
	err   error
}

func (r *dbReadRows) Next() bool {
	if r.Rows.Next() {
		return true
	}
	r.Close()
	return false
}

func (r *dbReadRows) Scan(dest ...any) error {
	err := r.Rows.Scan(dest...)
	if err != nil && r.err == nil {
		r.err = err
	}
	return err
}

func (r *dbReadRows) Close() error {
	err := r.Rows.Close()
	if r.close != nil {
		r.close(errors.Join(r.err, err, r.Rows.Err()))
		r.close = nil
	}
	return err
}

func (r DBReader) query(query string, args ...any) (dbRows, error) {
	conn, hold, err := r.acquire(r.ctx, &r.trace)
	if err != nil {
		return nil, err
	}
	phase := r.trace.start("query")
	release := func(err error) {
		conn.Close()
		phase.end(err)
		hold.end(err)
	}
	rows, err := conn.QueryContext(r.ctx, query, args...)
	if err != nil {
		release(err)
		return nil, err
	}
	return &dbReadRows{Rows: rows, close: release}, nil
}

type dbRow func(...any) error

func (row dbRow) Scan(dest ...any) error { return row(dest...) }

func (r DBReader) row(query string, args ...any) dbRow {
	return func(dest ...any) error { return r.scan(query, args, dest...) }
}

func (r DBReader) scan(query string, args []any, dest ...any) (err error) {
	conn, hold, err := r.acquire(r.ctx, &r.trace)
	if err != nil {
		return err
	}
	phase := r.trace.start("query")
	defer func() {
		conn.Close()
		phase.end(err)
		hold.end(err)
	}()
	return conn.QueryRowContext(r.ctx, query, args...).Scan(dest...)
}

func (r DBReader) begin() (*sql.Tx, func(error), error) {
	conn, hold, err := r.acquire(r.ctx, &r.trace)
	if err != nil {
		return nil, nil, err
	}
	begin := r.trace.start("begin")
	tx, err := conn.BeginTx(r.ctx, nil)
	begin.end(err)
	if err != nil {
		conn.Close()
		hold.end(err)
		return nil, nil, err
	}
	phase := r.trace.start("read_transaction")
	return tx, func(err error) {
		if conn == nil {
			return
		}
		tx.Rollback()
		conn.Close()
		conn = nil
		phase.end(err)
		hold.end(err)
	}, nil
}
