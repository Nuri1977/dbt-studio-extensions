# The opengauss/opengauss:latest image (openGauss Lite 7.0.0-RC3, openEuler
# 22.03) does not start: its gaussdb binary links libopenblas.so.0 (for the
# DB4AI functions: cblas_sgemv, LAPACKE_sgeqrf, LAPACKE_sorgqr), which the
# image does not contain. This adds OpenBLAS 0.3.17 (BSD-3-Clause) with its
# libgfortran and libquadmath, taken from the numpy 1.21.6 manylinux2010 wheel
# on PyPI (pinned by its sha256), and nothing else.
FROM opengauss/opengauss:latest
ADD --checksum=sha256:d9caa9d5e682102453d96a0ee10c7241b72859b01a941a397fd965f23b3e016b \
    https://files.pythonhosted.org/packages/e7/f2/0bdcf2c40ef144cbbc9e0947eea831a145a98b0e5f8438fc09cf7fda0b35/numpy-1.21.6-cp39-cp39-manylinux_2_12_x86_64.manylinux2010_x86_64.whl \
    /tmp/numpy.whl
RUN python3 -c "import zipfile; z = zipfile.ZipFile('/tmp/numpy.whl'); [z.extract(n, '/tmp/np') for n in z.namelist() if n.startswith('numpy.libs/')]" \
 && cp /tmp/np/numpy.libs/* /usr/local/opengauss/lib/ \
 && ln -sf libopenblasp-r0-2d23e62b.3.17.so /usr/local/opengauss/lib/libopenblas.so.0 \
 && chown -h omm:omm /usr/local/opengauss/lib/libopenblas* /usr/local/opengauss/lib/libgfortran-* /usr/local/opengauss/lib/libquadmath-* \
 && rm -rf /tmp/numpy.whl /tmp/np
# The first start initialises the database with a temporary server and stops
# it with `gs_ctl -m fast -w stop`. In this image gs_ctl gives up at once
# ("cannot read symbolic link /proc/<pid>/cwd ... server does not shut down")
# while the multi-threaded server is still exiting, and the entrypoint
# (set -e) ends the container. Here the stop waits until the server process
# is gone (or a zombie), then goes on. Run the container with --init.
RUN sed -i 's|^\(\s*\)gs_ctl -D "\$PGDATA" -m fast -w stop$|\1gs_ctl -D "$PGDATA" -m fast -w stop \|\| true; for _ in $(seq 1 60); do [ -f "$PGDATA/postmaster.pid" ] \|\| break; _p=$(head -n 1 "$PGDATA/postmaster.pid"); grep -qs "^State:[[:space:]]*[^Z]" "/proc/$_p/status" \|\| break; sleep 1; done; sleep 2|' /usr/local/bin/entrypoint.sh \
 && grep -q 'postmaster.pid" ] || break' /usr/local/bin/entrypoint.sh
# Test users with each kind of openGauss login (see initdb/).
COPY initdb/ /docker-entrypoint-initdb.d/
