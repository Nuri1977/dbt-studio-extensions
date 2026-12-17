# Bundled files

DolphinDB answers over its own binary API protocol, whose data forms and types are decoded by DolphinDB's API libraries, so the extension runs a small Java helper with DolphinDB's Java API (see `../README.md`). These files are inside the extension:

| File | What it is | Version | License |
|---|---|---|---|
| `dolphindb-javaapi-3.00.6.1.jar` | DolphinDB Java API (`com.dolphindb:dolphindb-javaapi`), unchanged from Maven Central | 3.00.6.1 | Apache License 2.0 |
| `slf4j-api-2.0.7.jar` | SLF4J API (`org.slf4j:slf4j-api`), the logging facade the Java API calls, unchanged from Maven Central | 2.0.7 | MIT |
| `slf4j-nop-2.0.7.jar` | SLF4J no-operation provider (`org.slf4j:slf4j-nop`): the Java API's log lines are dropped, so nothing but the answer reaches Studio, unchanged from Maven Central | 2.0.7 | MIT |
| `../helper/dolphindb-helper.jar` | The extension's own helper, built from `../helper/src/studio/dolphindb/DolphinDBHelper.java` by `../helper/build.sh` | 0.1.0 | Apache License 2.0 |

Checksums of the Maven Central jars (SHA-1 as published there, SHA-256 of the same files):

| File | SHA-1 | SHA-256 |
|---|---|---|
| `dolphindb-javaapi-3.00.6.1.jar` | `374ac815bb213456956894c8cb4f1a5ca27c3016` | `54b2b6a80a07557c1d34e76341105aa24795ec27af00728cffd50fd323e6f815` |
| `slf4j-api-2.0.7.jar` | `41eb7184ea9d556f23e18b5cb99cad1f8581fc00` | `5d6298b93a1905c32cda6478808ac14c2d4a47e91535e53c41f7feeb85d946f4` |
| `slf4j-nop-2.0.7.jar` | `a5b48a1a935615f0cc70148267bc0f6c4e437239` | `5411a0d44e2725182271230b9fb4c2c4062c1b5fa7df2d83e00c0302733db173` |

The Java API's own Maven dependencies that the helper never loads are left out: `lz4-java` (used only for LZ4-compressed transfers, which the helper does not ask for; it also carries native libraries), `javatuples` (streaming subscriptions only) and `jackson-annotations` (annotations, which Java ignores when absent). None of the bundled jars contains native code.

## DolphinDB Java API

The DolphinDB Java API is published by DolphinDB, Inc. under the Apache License 2.0 (its Maven POM declares "Apache License, Version 2.0"); the license text is at https://www.apache.org/licenses/LICENSE-2.0. The jar does not carry a LICENSE or NOTICE file of its own.

## SLF4J

```
Copyright (c) 2004-2023 QOS.ch
All rights reserved.

Permission is hereby granted, free  of charge, to any person obtaining
a  copy  of this  software  and  associated  documentation files  (the
"Software"), to  deal in  the Software without  restriction, including
without limitation  the rights to  use, copy, modify,  merge, publish,
distribute,  sublicense, and/or sell  copies of  the Software,  and to
permit persons to whom the Software  is furnished to do so, subject to
the following conditions:

The  above  copyright  notice  and  this permission  notice  shall  be
included in all copies or substantial portions of the Software.

THE  SOFTWARE IS  PROVIDED  "AS  IS", WITHOUT  WARRANTY  OF ANY  KIND,
EXPRESS OR  IMPLIED, INCLUDING  BUT NOT LIMITED  TO THE  WARRANTIES OF
MERCHANTABILITY,    FITNESS    FOR    A   PARTICULAR    PURPOSE    AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE,  ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
