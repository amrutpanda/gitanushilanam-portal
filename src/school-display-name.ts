// All roster queries alias schools as s. Keep the registry name and place separate
// in storage, and match the campus label on the Kalukheda workbook when reading.
export const schoolDisplayNameSql = `CASE
    WHEN s.name = 'JNV Ratlam I' AND s.place = 'Kalukheda' THEN s.name || ' - ' || s.place
    ELSE s.name END`;
