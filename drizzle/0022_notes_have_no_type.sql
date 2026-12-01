-- A table note is a note and nothing else: only a world marker has a type to
-- choose. The notes made while one could be picked for them lose it here.
UPDATE `markers` SET `type` = 'note' WHERE `kind` = 'player' AND `type` <> 'note';
