-- SQL-Bühne · Beispieldaten "Krautkopf" (Oracle)
-- Elektronische Preisschilder (ESL) der erfundenen Lebensmittelkette Krautkopf im ebenso erfundenen Ort Krautdorf.
-- Alle Namen, Adressen und Personen sind frei erfunden.
-- Achtung: löscht vorhandene ESL-Tabellen und legt sie neu an.

-- Aufräumen: alle ESL-Tabellen entfernen (falls vorhanden)
BEGIN
  FOR t IN (SELECT table_name FROM user_tables
            WHERE table_name IN ('PREISPROTOKOLL', 'FEHLERMELDUNG', 'ESL_ZUWEISUNG', 'PREIS', 'REGALPOSITION', 'ESL', 'GATEWAY', 'PRODUKT', 'FILIALE', 'FIRMWARE', 'ESL_TYP', 'ESL_LISTE')) LOOP
    EXECUTE IMMEDIATE 'DROP TABLE ' || t.table_name || ' CASCADE CONSTRAINTS PURGE';
  END LOOP;
END;
/

-- Stammtabellen (ohne Fremdschlüssel)
CREATE TABLE esl_typ (
  typ_id        NUMBER(3)     CONSTRAINT pk_esl_typ PRIMARY KEY,
  bezeichnung   VARCHAR2(30)  NOT NULL CONSTRAINT uk_esl_typ_bez UNIQUE,
  display_zoll  NUMBER(3,1)   NOT NULL CONSTRAINT ck_esl_typ_zoll CHECK (display_zoll > 0)
);

CREATE TABLE firmware (
  firmware_id    NUMBER(3)    CONSTRAINT pk_firmware PRIMARY KEY,
  versionsnummer VARCHAR2(10) NOT NULL CONSTRAINT uk_firmware_version UNIQUE,
  release_datum  DATE         NOT NULL
);

CREATE TABLE filiale (
  filiale_id    NUMBER(4)     CONSTRAINT pk_filiale PRIMARY KEY,
  filialnummer  VARCHAR2(10)  NOT NULL CONSTRAINT uk_filiale_nr UNIQUE,
  name          VARCHAR2(60)  NOT NULL,
  strasse       VARCHAR2(80)  NOT NULL,
  plz           VARCHAR2(4)   NOT NULL,
  ort           VARCHAR2(50)  NOT NULL,
  filialleiter  VARCHAR2(60)
);

CREATE TABLE produkt (
  produkt_id      NUMBER(6)     CONSTRAINT pk_produkt PRIMARY KEY,
  plu             VARCHAR2(10)  NOT NULL CONSTRAINT uk_produkt_plu UNIQUE,
  ean             VARCHAR2(13)  NOT NULL CONSTRAINT uk_produkt_ean UNIQUE,
  name            VARCHAR2(80)  NOT NULL,
  beschreibung    VARCHAR2(200),
  packungsgroesse VARCHAR2(20)  NOT NULL
);

-- Tabellen mit Fremdschlüsseln (Reihenfolge beachten: erst die referenzierten Tabellen!)
CREATE TABLE gateway (
  gateway_id   NUMBER(4)    CONSTRAINT pk_gateway PRIMARY KEY,
  seriennummer VARCHAR2(20) NOT NULL CONSTRAINT uk_gateway_serie UNIQUE,
  max_esl      NUMBER(4)    DEFAULT 500 NOT NULL CONSTRAINT ck_gateway_max CHECK (max_esl > 0),
  filiale_id   NUMBER(4)    NOT NULL CONSTRAINT fk_gateway_filiale REFERENCES filiale (filiale_id)
);

CREATE TABLE esl (
  esl_id           NUMBER(6)    CONSTRAINT pk_esl PRIMARY KEY,
  hardware_id      VARCHAR2(12) NOT NULL CONSTRAINT uk_esl_hw UNIQUE,
  batterie_prozent NUMBER(3)    NOT NULL CONSTRAINT ck_esl_batterie CHECK (batterie_prozent BETWEEN 0 AND 100),
  status           VARCHAR2(10) DEFAULT 'OK' NOT NULL
                   CONSTRAINT ck_esl_status CHECK (status IN ('OK','DEFEKT','OFFLINE')),
  gateway_id       NUMBER(4)    NOT NULL CONSTRAINT fk_esl_gateway  REFERENCES gateway (gateway_id),
  typ_id           NUMBER(3)    NOT NULL CONSTRAINT fk_esl_typ      REFERENCES esl_typ (typ_id),
  firmware_id      NUMBER(3)    NOT NULL CONSTRAINT fk_esl_firmware REFERENCES firmware (firmware_id)
);

CREATE TABLE regalposition (
  position_id NUMBER(5)    CONSTRAINT pk_regalposition PRIMARY KEY,
  filiale_id  NUMBER(4)    NOT NULL CONSTRAINT fk_regal_filiale REFERENCES filiale (filiale_id),
  gang_nr     NUMBER(2)    NOT NULL,
  regal_nr    NUMBER(2)    NOT NULL,
  ebene       VARCHAR2(10) NOT NULL CONSTRAINT ck_regal_ebene CHECK (ebene IN ('unten','mitte','oben')),
  CONSTRAINT uk_regalposition UNIQUE (filiale_id, gang_nr, regal_nr, ebene)
);

CREATE TABLE preis (
  preis_id    NUMBER(8)    CONSTRAINT pk_preis PRIMARY KEY,
  produkt_id  NUMBER(6)    NOT NULL CONSTRAINT fk_preis_produkt REFERENCES produkt (produkt_id),
  filiale_id  NUMBER(4)    NOT NULL CONSTRAINT fk_preis_filiale REFERENCES filiale (filiale_id),
  preistyp    VARCHAR2(10) NOT NULL CONSTRAINT ck_preis_typ CHECK (preistyp IN ('NORMAL','AKTION')),
  betrag      NUMBER(6,2)  NOT NULL CONSTRAINT ck_preis_betrag CHECK (betrag > 0),
  gueltig_von DATE         NOT NULL,
  gueltig_bis DATE,
  CONSTRAINT uk_preis UNIQUE (produkt_id, filiale_id, preistyp, gueltig_von),
  CONSTRAINT ck_preis_zeitraum CHECK (gueltig_bis IS NULL OR gueltig_bis >= gueltig_von)
);

CREATE TABLE esl_zuweisung (
  zuweisung_id   NUMBER(8) CONSTRAINT pk_esl_zuweisung PRIMARY KEY,
  esl_id         NUMBER(6) NOT NULL CONSTRAINT fk_zuw_esl      REFERENCES esl (esl_id),
  produkt_id     NUMBER(6) NOT NULL CONSTRAINT fk_zuw_produkt  REFERENCES produkt (produkt_id),
  position_id    NUMBER(5) NOT NULL CONSTRAINT fk_zuw_position REFERENCES regalposition (position_id),
  zugewiesen_am  DATE      NOT NULL,
  entfernt_am    DATE,
  CONSTRAINT uk_zuweisung UNIQUE (esl_id, zugewiesen_am),
  CONSTRAINT ck_zuw_zeitraum CHECK (entfernt_am IS NULL OR entfernt_am >= zugewiesen_am)
);

CREATE TABLE fehlermeldung (
  meldung_id   NUMBER(8)    CONSTRAINT pk_fehlermeldung PRIMARY KEY,
  esl_id       NUMBER(6)    NOT NULL CONSTRAINT fk_fehler_esl REFERENCES esl (esl_id),
  fehlertyp    VARCHAR2(20) NOT NULL,
  beschreibung VARCHAR2(200),
  gemeldet_am  DATE         NOT NULL,
  status       VARCHAR2(10) DEFAULT 'OFFEN' NOT NULL CONSTRAINT ck_fehler_status CHECK (status IN ('OFFEN','BEHOBEN'))
);

CREATE TABLE preisprotokoll (
  protokoll_id       NUMBER(10)  CONSTRAINT pk_preisprotokoll PRIMARY KEY,
  esl_id             NUMBER(6)   NOT NULL CONSTRAINT fk_proto_esl     REFERENCES esl (esl_id),
  produkt_id         NUMBER(6)   NOT NULL CONSTRAINT fk_proto_produkt REFERENCES produkt (produkt_id),
  angezeigter_betrag NUMBER(6,2) NOT NULL,
  angezeigt_am       DATE        NOT NULL
);

-- Testdaten
INSERT INTO esl_typ (typ_id, bezeichnung, display_zoll) VALUES (1, 'Display 2,9 Zoll', 2.9);
INSERT INTO esl_typ (typ_id, bezeichnung, display_zoll) VALUES (2, 'Display 7,5 Zoll', 7.5);

INSERT INTO firmware (firmware_id, versionsnummer, release_datum) VALUES (1, 'v2.1', DATE '2025-03-10');
INSERT INTO firmware (firmware_id, versionsnummer, release_datum) VALUES (2, 'v2.3', DATE '2025-09-01');
INSERT INTO firmware (firmware_id, versionsnummer, release_datum) VALUES (3, 'v3.0', DATE '2026-06-15');

INSERT INTO filiale (filiale_id, filialnummer, name, strasse, plz, ort, filialleiter) VALUES (1, 'F101', 'Krautkopf Zentrum', 'Krautgasse 1', '1234', 'Krautdorf', 'Mia Krautner');
INSERT INTO filiale (filiale_id, filialnummer, name, strasse, plz, ort, filialleiter) VALUES (2, 'F102', 'Krautkopf Am Bach', 'Rübenweg 12', '1234', 'Krautdorf', 'Jonas Rübl');
INSERT INTO filiale (filiale_id, filialnummer, name, strasse, plz, ort, filialleiter) VALUES (3, 'F103', 'Krautkopf Süd', 'Kohlstraße 7', '1234', 'Krautdorf', NULL);

INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (1, 'P1001', '9000000010011', 'Vollmilch 1 l', 'Frischmilch 3,5 % Fett', '1 l');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (2, 'P1002', '9000000010028', 'Butter 250 g', NULL, '250 g');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (3, 'P1003', '9000000010035', 'Toastbrot', 'Weizentoast, geschnitten', '500 g');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (4, 'P1004', '9000000010042', 'Bio-Eier 10 Stk', NULL, '10 Stk');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (5, 'P1005', '9000000010059', 'Spaghetti 500 g', 'Hartweizennudeln', '500 g');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (6, 'P1006', '9000000010066', 'Mineralwasser 6x1,5 l', NULL, '9 l');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (7, 'P1007', '9000000010073', 'Vollmilchschokolade', 'Alpenmilchschokolade', '100 g');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (8, 'P1008', '9000000010080', 'Äpfel Gala 1 kg', 'Österreichische Äpfel', '1 kg');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (9, 'P1009', '9000000010097', 'Röstkaffee gemahlen', NULL, '500 g');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (10, 'P1010', '9000000010103', 'Olivenöl nativ extra', 'Kaltgepresst', '750 ml');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (11, 'P1011', '9000000010110', 'Haferflocken zart', NULL, '500 g');
INSERT INTO produkt (produkt_id, plu, ean, name, beschreibung, packungsgroesse) VALUES (12, 'P1012', '9000000010127', 'Tomaten passiert', 'Passierte Tomaten', '400 g');

INSERT INTO gateway (gateway_id, seriennummer, max_esl, filiale_id) VALUES (1, 'GW-Z-001', 500, 1);
INSERT INTO gateway (gateway_id, seriennummer, max_esl, filiale_id) VALUES (2, 'GW-Z-002', 300, 1);
INSERT INTO gateway (gateway_id, seriennummer, max_esl, filiale_id) VALUES (3, 'GW-B-001', 500, 2);
INSERT INTO gateway (gateway_id, seriennummer, max_esl, filiale_id) VALUES (4, 'GW-B-002', 500, 2);
INSERT INTO gateway (gateway_id, seriennummer, max_esl, filiale_id) VALUES (5, 'GW-S-001', 300, 3);

INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (1, 'E-0001', 87, 'OK', 1, 1, 3);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (2, 'E-0002', 64, 'OK', 1, 1, 3);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (3, 'E-0003', 15, 'OK', 1, 2, 2);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (4, 'E-0004', 92, 'OK', 2, 1, 3);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (5, 'E-0005', 48, 'OK', 2, 2, 2);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (6, 'E-0006', 0, 'DEFEKT', 3, 1, 1);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (7, 'E-0007', 73, 'OK', 3, 1, 3);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (8, 'E-0008', 18, 'OK', 3, 2, 2);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (9, 'E-0009', 55, 'OK', 4, 2, 3);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (10, 'E-0010', 81, 'OK', 4, 1, 2);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (11, 'E-0011', 39, 'OFFLINE', 5, 1, 1);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (12, 'E-0012', 95, 'OK', 5, 2, 3);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (13, 'E-0013', 12, 'OK', 5, 1, 2);
INSERT INTO esl (esl_id, hardware_id, batterie_prozent, status, gateway_id, typ_id, firmware_id) VALUES (14, 'E-0014', 100, 'OK', 2, 2, 3);

INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (1, 1, 3, 2, 'oben');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (2, 1, 3, 2, 'mitte');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (3, 1, 3, 3, 'unten');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (4, 1, 4, 1, 'oben');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (5, 2, 2, 1, 'oben');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (6, 2, 2, 1, 'mitte');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (7, 2, 5, 4, 'unten');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (8, 2, 5, 4, 'oben');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (9, 3, 1, 1, 'oben');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (10, 3, 1, 2, 'mitte');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (11, 3, 6, 3, 'unten');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (12, 1, 4, 1, 'mitte');
INSERT INTO regalposition (position_id, filiale_id, gang_nr, regal_nr, ebene) VALUES (13, 1, 4, 2, 'unten');

INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (1, 1, 1, 'NORMAL', 1.29, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (2, 2, 1, 'NORMAL', 2.49, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (3, 3, 1, 'NORMAL', 1.19, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (4, 5, 1, 'NORMAL', 1.09, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (5, 7, 1, 'NORMAL', 0.99, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (6, 1, 2, 'NORMAL', 1.34, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (7, 2, 2, 'NORMAL', 2.54, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (8, 3, 2, 'NORMAL', 1.24, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (9, 5, 2, 'NORMAL', 1.14, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (10, 7, 2, 'NORMAL', 1.04, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (11, 1, 3, 'NORMAL', 1.29, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (12, 2, 3, 'NORMAL', 2.49, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (13, 3, 3, 'NORMAL', 1.19, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (14, 5, 3, 'NORMAL', 1.09, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (15, 7, 3, 'NORMAL', 0.99, DATE '2026-01-01', NULL);
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (16, 1, 1, 'AKTION', 0.99, DATE '2026-11-23', DATE '2026-11-29');
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (17, 2, 1, 'AKTION', 1.99, DATE '2026-11-23', DATE '2026-11-29');
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (18, 5, 2, 'AKTION', 0.79, DATE '2026-11-30', DATE '2026-12-06');
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (19, 7, 3, 'AKTION', 0.69, DATE '2026-11-30', DATE '2026-12-06');
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (20, 3, 1, 'AKTION', 0.99, DATE '2026-12-07', DATE '2026-12-13');
INSERT INTO preis (preis_id, produkt_id, filiale_id, preistyp, betrag, gueltig_von, gueltig_bis) VALUES (21, 1, 2, 'AKTION', 0.99, DATE '2026-11-23', DATE '2026-11-29');

INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (1, 1, 1, 1, DATE '2026-09-01', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (2, 2, 2, 2, DATE '2026-09-01', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (3, 3, 3, 3, DATE '2026-09-03', DATE '2026-10-15');
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (4, 3, 4, 12, DATE '2026-10-15', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (5, 4, 5, 4, DATE '2026-09-05', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (6, 5, 6, 13, DATE '2026-09-07', DATE '2026-11-02');
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (7, 5, 7, 3, DATE '2026-11-02', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (8, 6, 8, 5, DATE '2026-09-10', DATE '2026-10-20');
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (9, 7, 9, 6, DATE '2026-09-10', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (10, 8, 10, 7, DATE '2026-09-12', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (11, 9, 11, 8, DATE '2026-09-12', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (12, 10, 12, 5, DATE '2026-10-20', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (13, 11, 1, 9, DATE '2026-09-15', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (14, 12, 2, 10, DATE '2026-09-15', NULL);
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (15, 13, 3, 11, DATE '2026-09-20', DATE '2026-11-10');
INSERT INTO esl_zuweisung (zuweisung_id, esl_id, produkt_id, position_id, zugewiesen_am, entfernt_am) VALUES (16, 13, 5, 11, DATE '2026-11-10', NULL);

INSERT INTO fehlermeldung (meldung_id, esl_id, fehlertyp, beschreibung, gemeldet_am, status) VALUES (1, 6, 'DEFEKT', 'Display schwarz', TO_DATE('2026-10-19 08:15','YYYY-MM-DD HH24:MI'), 'BEHOBEN');
INSERT INTO fehlermeldung (meldung_id, esl_id, fehlertyp, beschreibung, gemeldet_am, status) VALUES (2, 3, 'BATTERIE', 'Batterie unter 20 %', TO_DATE('2026-11-18 06:00','YYYY-MM-DD HH24:MI'), 'OFFEN');
INSERT INTO fehlermeldung (meldung_id, esl_id, fehlertyp, beschreibung, gemeldet_am, status) VALUES (3, 8, 'BATTERIE', 'Batterie unter 20 %', TO_DATE('2026-11-19 06:00','YYYY-MM-DD HH24:MI'), 'OFFEN');
INSERT INTO fehlermeldung (meldung_id, esl_id, fehlertyp, beschreibung, gemeldet_am, status) VALUES (4, 11, 'OFFLINE', NULL, TO_DATE('2026-11-20 14:30','YYYY-MM-DD HH24:MI'), 'OFFEN');
INSERT INTO fehlermeldung (meldung_id, esl_id, fehlertyp, beschreibung, gemeldet_am, status) VALUES (5, 13, 'BATTERIE', 'Batterie unter 20 %', TO_DATE('2026-11-21 06:00','YYYY-MM-DD HH24:MI'), 'OFFEN');
INSERT INTO fehlermeldung (meldung_id, esl_id, fehlertyp, beschreibung, gemeldet_am, status) VALUES (6, 6, 'DEFEKT', NULL, TO_DATE('2026-11-05 09:40','YYYY-MM-DD HH24:MI'), 'OFFEN');

INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (1, 1, 1, 1.29, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (2, 1, 1, 0.99, TO_DATE('2026-11-23 06:05','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (3, 2, 2, 2.49, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (4, 2, 2, 1.99, TO_DATE('2026-11-23 06:05','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (5, 4, 5, 1.09, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (6, 7, 9, 5.99, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (7, 5, 7, 0.99, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (8, 10, 12, 0.89, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));
INSERT INTO preisprotokoll (protokoll_id, esl_id, produkt_id, angezeigter_betrag, angezeigt_am) VALUES (9, 12, 2, 2.49, TO_DATE('2026-11-16 06:00','YYYY-MM-DD HH24:MI'));

COMMIT;
