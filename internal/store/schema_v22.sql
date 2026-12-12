-- Schema v22: design references and clickable code-mode designs.
-- ref_images: the person's images (chat image IDs, JSON array) a task is built from, e.g. the design mockups
-- they sent PM; design and dev runs get them as files.
-- site_artifact: a code-mode design's built preview (a .tar.gz of static files), served so the person can
-- click through it like an HTML prototype.
ALTER TABLE tasks ADD COLUMN ref_images TEXT NOT NULL DEFAULT '[]';
ALTER TABLE prototypes ADD COLUMN site_artifact TEXT NOT NULL DEFAULT '';
-- site_token: the unguessable path the preview is served under (a sandboxed page cannot send the login cookie).
ALTER TABLE prototypes ADD COLUMN site_token TEXT NOT NULL DEFAULT '';
