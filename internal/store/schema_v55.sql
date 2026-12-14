-- One feedback submission per rejected design version. Keep chat uploads in selection order.
CREATE TABLE IF NOT EXISTS prototype_feedback_images (
  prototype_id TEXT NOT NULL REFERENCES prototypes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 3),
  image_id TEXT NOT NULL UNIQUE REFERENCES images(id),
  PRIMARY KEY(prototype_id, position)
);
