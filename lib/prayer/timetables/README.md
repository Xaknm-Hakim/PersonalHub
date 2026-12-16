# Prayer timetables

The daily prayer tracker reads one CSV file per zone and year here:

    SGR01-2026.csv

Format (header line required, one row per day, Malaysian local time):

    date,subuh,zohor,asar,maghrib,isyak
    2026-12-17,05:52,13:19,16:36,19:30,20:44

- The zone is set by `PERSONALHUB_PRAYER_ZONE` (default `SGR01`, the JAKIM zone for most of Selangor).
- Times are used only to close each prayer's window. They are not shown in the app.
- Without a file, or for a date a file does not cover, no debt is created for that day.
- A file with a malformed row is skipped and logged. Nothing is guessed.
- Replace the file each year. The server reads files at start-up, so restart the app after adding one.
