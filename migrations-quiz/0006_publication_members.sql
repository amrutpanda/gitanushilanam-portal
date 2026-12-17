CREATE TABLE competition_publication_members (
    publication TEXT NOT NULL REFERENCES competition_publications(id),participant TEXT NOT NULL,
    reasons TEXT NOT NULL CHECK(json_valid(reasons)),PRIMARY KEY(publication,participant)
) STRICT;
CREATE INDEX competition_member_person ON competition_publication_members(participant,publication);
INSERT INTO competition_publication_members
SELECT p.id,json_extract(j.value,'$.participant'),json_extract(j.value,'$.reasons') FROM competition_publications p,json_each(p.selection) j;
CREATE TRIGGER competition_publication_members_added AFTER INSERT ON competition_publications
BEGIN
    INSERT INTO competition_publication_members SELECT NEW.id,json_extract(value,'$.participant'),json_extract(value,'$.reasons') FROM json_each(NEW.selection);
END;
