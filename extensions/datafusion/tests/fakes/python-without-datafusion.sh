#!/bin/sh
# Runs python3 with tests/fakes/no-datafusion first on sys.path, so
# `import datafusion` fails whatever is installed. The extension starts the
# bridge as `python -I bridge.py`, and -I ignores PYTHONPATH, so the path is
# added by hand.
FAKES="$(cd "$(dirname "$0")" && pwd)/no-datafusion"
[ "$1" = "-I" ] && shift
exec python3 -I -c 'import runpy, sys; sys.path.insert(0, sys.argv.pop(1)); sys.argv = sys.argv[1:]; runpy.run_path(sys.argv[0], run_name="__main__")' "$FAKES" "$@"
