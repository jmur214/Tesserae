# SGP4 reference vectors

`SGP4-VER.TLE` and `tcppver.out` are the verification cases and expected
output from Vallado, Crawford, Hujsak and Kelso, "Revisiting Spacetrack
Report #3" (AIAA 2006-6753), as distributed with python-sgp4
(github.com/brandon-rhodes/python-sgp4, MIT licence), fetched 2026-12-11.

Each line 2 in `SGP4-VER.TLE` carries the start, stop and step (minutes) of
the propagation after column 69. `tcppver.out` gives, for each case, minutes
since epoch then position (km) and velocity (km/s) in TEME. Cases that end
early do so because SGP4 reports an error there (decay or invalid elements).
