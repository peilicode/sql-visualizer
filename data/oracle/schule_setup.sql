-- SQL-Bühne · Beispieldaten "Schule" (Oracle)
-- Legt die Tabellen KLASSE und SCHUELER neu an und füllt sie mit Testdaten.
-- Achtung: löscht vorhandene Tabellen mit diesen Namen im aktuellen Schema.
--
-- Absichtlich eingebaute Sonderfälle:
--   * Hannah hat keine Klasse (klasse_id IS NULL)
--   * Ivo hat noch keine Note (note IS NULL)
--   * Klasse 3DHIF hat keine Schüler:innen
--   * Noten liegen auf beiden Seiten der WHERE-Grenze "note <= 3"

BEGIN
  FOR t IN (SELECT table_name FROM user_tables
            WHERE table_name IN ('SCHUELER', 'KLASSE')) LOOP
    EXECUTE IMMEDIATE 'DROP TABLE ' || t.table_name || ' CASCADE CONSTRAINTS PURGE';
  END LOOP;
END;
/

CREATE TABLE klasse (
  id      NUMBER(3)     CONSTRAINT pk_klasse PRIMARY KEY,
  klasse  VARCHAR2(10)  NOT NULL CONSTRAINT uk_klasse_name UNIQUE
);

CREATE TABLE schueler (
  id         NUMBER(5)     CONSTRAINT pk_schueler PRIMARY KEY,
  name       VARCHAR2(40)  NOT NULL,
  note       NUMBER(1)     CONSTRAINT ck_schueler_note CHECK (note BETWEEN 1 AND 5),
  klasse_id  NUMBER(3)     CONSTRAINT fk_schueler_klasse REFERENCES klasse (id)
);

INSERT INTO klasse (id, klasse) VALUES (1, '3AHIF');
INSERT INTO klasse (id, klasse) VALUES (2, '3BHIF');
INSERT INTO klasse (id, klasse) VALUES (3, '3CHIF');
INSERT INTO klasse (id, klasse) VALUES (4, '3DHIF');

INSERT INTO schueler (id, name, note, klasse_id) VALUES (1, 'Lena',   1,    1);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (2, 'Ben',    4,    1);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (3, 'Clara',  2,    2);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (4, 'David',  5,    2);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (5, 'Anna',   3,    3);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (6, 'Fatima', 2,    3);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (7, 'Hannah', 3,    NULL);
INSERT INTO schueler (id, name, note, klasse_id) VALUES (8, 'Ivo',    NULL, 1);

COMMIT;
