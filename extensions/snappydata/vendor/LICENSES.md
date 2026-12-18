# Bundled files

SnappyData's JDBC client port speaks SnappyData's own Thrift protocol, which only SnappyData's own JDBC client speaks, so the extension runs a small Java helper with that client (see `../README.md`). These files are inside the extension, all unchanged from Maven Central:

| File | What it is | Version | License |
|---|---|---|---|
| `snappydata-jdbc_2.11-1.3.1-only.jar` | SnappyData JDBC client driver classes (`io.snappydata:snappydata-jdbc_2.11:1.3.1`, classifier `only`: the driver without its dependencies) | 1.3.1 | Apache License 2.0 |
| `snappydata-store-client-1.6.7.jar` | SnappyData store client (`io.snappydata:snappydata-store-client`) | 1.6.7 | Apache License 2.0 |
| `snappydata-store-shared-1.6.7.jar` | SnappyData store shared classes (`io.snappydata:snappydata-store-shared`) | 1.6.7 | Apache License 2.0 |
| `gemfire-shared-1.6.7.jar` | GemFire shared classes used by the client (`io.snappydata:gemfire-shared`) | 1.6.7 | Apache License 2.0 |
| `gemfire-trove-1.6.7.jar` | Collections library used by the client (`io.snappydata:gemfire-trove`, a repackaged GNU Trove) | 1.6.7 | GNU Lesser General Public License 2.1 |
| `libthrift-0.9.3.jar` | Apache Thrift runtime (`org.apache.thrift:libthrift`) | 0.9.3 | Apache License 2.0 |
| `spark-unsafe_2.11-2.1.3.jar` | Apache Spark unsafe memory classes (`org.apache.spark:spark-unsafe_2.11`) | 2.1.3 | Apache License 2.0 |
| `commons-io-2.11.0.jar` | Apache Commons IO (`commons-io:commons-io`) | 2.11.0 | Apache License 2.0 |
| `log4j-api-2.17.2.jar` | Apache Log4j API (`org.apache.logging.log4j:log4j-api`) | 2.17.2 | Apache License 2.0 |
| `log4j-core-2.17.2.jar` | Apache Log4j core (`org.apache.logging.log4j:log4j-core`; 2.17.2 has the Log4Shell fixes) | 2.17.2 | Apache License 2.0 |
| `slf4j-api-1.7.32.jar` | SLF4J API (`org.slf4j:slf4j-api`) | 1.7.32 | MIT |
| `../helper/snappydata-helper.jar` | The extension's own helper, built from `../helper/src/studio/snappydata/SnappyDataHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

Together about 6 MB. Maven Central also has a shaded single jar (`snappydata-jdbc_2.11-1.3.1.jar`, 9 MB); it is not used because it carries native JNA libraries (`.so`, `.dll`, `.jnilib`), which the extension does not ship. The client then sets its socket options without JNA.

`gemfire-trove` is under the LGPL 2.1: it is bundled unchanged as a separate jar on the helper's class path, so it can be replaced with another build of the same library; its source is published on Maven Central next to the jar (`gemfire-trove-1.6.7-sources.jar`). The other jars carry their license texts and notices inside (`META-INF/`); the Apache License 2.0 is at https://www.apache.org/licenses/LICENSE-2.0 and the LGPL 2.1 at https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html.

Checksums (SHA-1 as published on Maven Central, SHA-256 of the same files):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `snappydata-jdbc_2.11-1.3.1-only.jar` | `e3806a19e2fefeae9fef8e33832a1fe0069294b7` | `07aee6f0a2d0aa16c945d42b91a00cbae77112d695327f6a36d57f1564f0abf1` |
| `snappydata-store-client-1.6.7.jar` | `801570d915c56b0444025ad6510568534d11cf5c` | `3a0767c5b05a29b68b8d60e705ad487891a6372164bed8fb9ff40e5198fbafc0` |
| `snappydata-store-shared-1.6.7.jar` | `c86b4d477b37fc9d4d7290371064a6f6fd9c48dc` | `b8ed8bea11a27cf01033f125b2e6095e37c096d22a8ff7fb998e075a8acb6767` |
| `gemfire-shared-1.6.7.jar` | `bcc84089067579c22cccc6fd7e726303dc87811f` | `0ff927a62c77fa54bf46bba0c00c942d19214493fd0c46d5ce44c429cf594a3e` |
| `gemfire-trove-1.6.7.jar` | `5619460146534d48c3ec691a0a212677388affcc` | `fff2336d09f02e5766403b4460d667d9cdf85acde488f86f01e5fc4df7fb6593` |
| `libthrift-0.9.3.jar` | `8625e8f9b6f49b881fa5fd143172c2833df1ce47` | `bca5e8cdee1e0fbf563de7d41c452385e7bed69723fa28225a9ce718a8ee3419` |
| `spark-unsafe_2.11-2.1.3.jar` | `f573a05e38068fe3fbe5253cc1a9c4fa940ff100` | `0de1b22d2f83862355593cb3442f60b81543b13aeab27feb827098fb89d60365` |
| `commons-io-2.11.0.jar` | `a2503f302b11ebde7ebc3df41daebe0e4eea3689` | `961b2f6d87dbacc5d54abf45ab7a6e2495f89b75598962d8c723cea9bc210908` |
| `log4j-api-2.17.2.jar` | `f42d6afa111b4dec5d2aea0fe2197240749a4ea6` | `09351b5a03828f369cdcff76f4ed39e6a6fc20f24f046935d0b28ef5152f8ce4` |
| `log4j-core-2.17.2.jar` | `fa43ba4467f5300b16d1e0742934149bfc5ac564` | `5adb34ff4197cd16a8d24f63035856a933cb59562a6888dde86e9450fcfef646` |
| `slf4j-api-1.7.32.jar` | `cdcff33940d9f2de763bc41ea05a0be5941176c3` | `3624f8474c1af46d75f98bc097d7864a323c81b3808aa43689a6e1c601c027be` |

The client is SnappyData's last release (1.3.1, 2022); it talks to SnappyData 1.x clusters (tested with the `snappydatainc/snappydata` Docker image, a SnappyData 1.0.2.1 cluster).
