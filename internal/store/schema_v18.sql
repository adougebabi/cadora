-- Schema v18: task labels (bug, 优化, 新功能, 体验, 技术债, or anything the person types). A JSON array of
-- strings; tasks from before this version get an empty array.
ALTER TABLE tasks ADD COLUMN labels TEXT NOT NULL DEFAULT '[]';
