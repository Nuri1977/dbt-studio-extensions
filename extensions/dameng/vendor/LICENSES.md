# Bundled files

DM8 servers speak Dameng's own protocol. Dameng's Node driver (`dmdb` on npm) is published with no licence, so the extension runs a small Java helper with Dameng's JDBC driver instead (see `../README.md`).

| File | What it is | Version | License |
|---|---|---|---|
| `../helper/dameng-helper.jar` | The extension's own helper, built from `../helper/src/studio/dameng/DamengHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

## The Dameng JDBC driver is not bundled

The driver (`DmJdbcDriver18.jar`) comes with every DM8 installation (`drivers/jdbc/`) and is also on Maven Central as `com.dameng:DmJdbcDriver18`. Its licence is not clear enough to pass it on inside another product:

- the Maven Central POM names "The Apache License, Version 2.0", but the jar itself carries no licence text;
- the DM8 software licence that ships with the driver in a DM8 installation (`license_en.txt`) says the product may not be passed on or used by third parties.

So this folder holds **no driver jar**: each user points the connection's **JDBC driver jar** (advanced settings) to a copy they have.

Where to get it:

- from a DM8 installation: `<DM8 folder>/drivers/jdbc/DmJdbcDriver18.jar` (in the Docker image used for the tests: `/home/dmdba/dmdbms/drivers/jdbc/DmJdbcDriver18.jar`);
- from Maven Central: https://repo1.maven.org/maven2/com/dameng/DmJdbcDriver18/ (pick a version folder, then `DmJdbcDriver18-<version>.jar`).

The extension was tested with **8.1.3.140** from Maven Central (`DmJdbcDriver18-8.1.3.140.jar`, SHA-1 `c46a1f247f513b1dd758f56bde502459cc103ea2`, as published there) and with the `DmJdbcDriver18.jar` of the DM8 image (8.1.3.12). The helper loads `dm.jdbc.driver.DmDriver` by name; the older `DmJdbcDriver17.jar` and `DmJdbcDriver16.jar` builds were not tested.
