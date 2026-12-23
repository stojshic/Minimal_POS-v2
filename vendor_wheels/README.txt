Pre-downloaded Windows wheels for offline/fast install
=======================================================

run_all.ps1 installs Python dependencies from this folder with
"pip install --no-index --find-links vendor_wheels -r requirements.txt"
when it finds .whl files here, instead of downloading everything from
PyPI. If this folder is empty (the normal state in a fresh git checkout -
these files are gitignored, only this README is tracked), it just falls
back to a normal "pip install -r requirements.txt" and downloads as usual.

This folder is NOT required for the app to work - it's purely a speed
optimization for a customer install, so a fresh setup doesn't have to wait
on ~35 small downloads from PyPI.

Regenerating this folder
-------------------------
Run ./build_wheels.sh (needs uv: "pip install uv"). It downloads the wheels
for the Python version set at the top of run_all.ps1 - the one run_all.ps1
installs on a customer PC - and checks that they can be installed without
internet. The release workflow runs it for every release.

The wheels themselves are never committed to git (see .gitignore) - only
this README is tracked. A deployment zip for a customer PC should include
the actual .whl files generated here alongside this README.
