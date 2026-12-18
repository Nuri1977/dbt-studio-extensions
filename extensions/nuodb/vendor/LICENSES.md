# Bundled files

NuoDB's SQL clients speak NuoDB's own wire protocol, which only NuoDB's own drivers speak, so the extension runs a small Java helper with NuoDB's JDBC driver (see `../README.md`). These files are inside the extension:

| File | What it is | Version | License |
|---|---|---|---|
| `nuodb-jdbc-24.3.2.jar` | NuoDB JDBC driver (`com.nuodb.jdbc:nuodb-jdbc`), unchanged from Maven Central | 24.3.2 (the newest on Maven Central in December 2026) | BSD 3-Clause License |
| `../helper/nuodb-helper.jar` | The extension's own helper, built from `../helper/src/studio/nuodb/NuoDBHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

Checksums of the Maven Central jar (SHA-1 as published there, SHA-256 of the same file):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `nuodb-jdbc-24.3.2.jar` | `5966f56a8c44ac16891579774caad4e5df644d3e` | `9008e096e8c610d65c1dc101ffc47def34cc11c850d492f293b0d44cfebcab4b` |

Where it comes from: https://repo1.maven.org/maven2/com/nuodb/jdbc/nuodb-jdbc/24.3.2/. The driver's POM gives its licence as the "BSD 3-Clause License" (https://opensource.org/licenses/BSD-3-Clause) and NuoDB as its developer; the jar holds only NuoDB's own classes (`com.nuodb.*`, no other libraries inside) and no licence file of its own, so the licence text is repeated here, as the licence asks.

## BSD 3-Clause License (NuoDB JDBC driver)

Copyright holder: NuoDB, as named in the driver's POM (the jar and POM carry no copyright line of their own; NuoDB is today part of Dassault Systemes SE). All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## The NuoDB server is not part of the extension

The extension carries only the client driver. NuoDB itself (the admin process, storage managers and transaction engines) is installed and licensed separately; current NuoDB releases need a licence installed in the domain before a database can start (see `../README.md`, "Not tested yet").
