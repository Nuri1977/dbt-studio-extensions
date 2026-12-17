// The Java half of the OpenLink Virtuoso extension of Rosetta DBT Studio
// (Apache-2.0).
//
// Virtuoso's SQL port (1111 by default) speaks OpenLink's own binary
// protocol, which only OpenLink's clients speak; there is no client for
// Node. So main.js runs this small program with the user's Java and the
// Virtuoso JDBC driver (vendor/virtjdbc4_3-3.123.jar, unmodified, GPL-2.0
// with OpenLink's client-library exemption: see vendor/LICENSES.md) for each
// request:
//
//   java -cp virtuoso-helper.jar:virtjdbc4_3-3.123.jar studio.virtuoso.VirtuosoHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema" | "catalogs",
//                 "conn": {"host", "port", "catalog", "user", "password",
//                          "attributes", "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000,
//                 "catalogs": ["DB"], "system": false}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
package studio.virtuoso;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.sql.Blob;
import java.sql.Clob;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.Driver;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Timestamp;
import java.sql.Types;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

public final class VirtuosoHelper {
  static final String DRIVER_CLASS = "virtuoso.jdbc4.Driver";
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;
  static final int CONNECT_TIMEOUT_SECONDS = 20;
  // The precision Virtuoso gives computed DECIMAL values (SUM, AVG).
  static final int COMPUTED_PRECISION = 40;
  // What a LONG NVARCHAR value is shown as: the Virtuoso JDBC driver (3.123)
  // reads such values wrongly (it counts their length in bytes and reads
  // half of them, or fails), so they are not read at all.
  static final String LONG_NVARCHAR =
      "(LONG NVARCHAR: the Virtuoso JDBC driver cannot read it; select CAST(column AS NVARCHAR) instead)";

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile boolean cancelled;
  private static volatile boolean answered;
  private static int queryTimeout;
  private static PrintWriter out;

  private VirtuosoHelper() {}

  public static void main(String[] args) throws Exception {
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    out = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8), false);
    String first = in.readLine();
    if (first == null) return;
    Map<String, Object> request;
    try {
      request = Json.parseObject(first);
    } catch (RuntimeException error) {
      answer(out, error("The request is not valid JSON: " + error.getMessage()));
      return;
    }
    Thread work = new Thread(() -> {
      Map<String, Object> result;
      try {
        result = handle(request);
      } catch (SQLException error) {
        result = error(cancelled ? "Query cancelled" : describe(error));
      } catch (Throwable error) {
        result = error(cancelled ? "Query cancelled" : String.valueOf(error));
      } finally {
        closeQuietly();
      }
      answer(out, result);
      System.exit(0);
    }, "virtuoso-request");
    work.setDaemon(true);
    work.start();
    String line;
    while ((line = in.readLine()) != null) {
      if (line.contains("\"cancel\"")) {
        stop(out, "Query cancelled");
        return;
      }
    }
    if (!answered) stop(out, "Query cancelled");
  }

  // Stop. Statement.cancel() makes the server end a running statement
  // ("SR337: Transaction aborted due to async rollback"), but the driver's
  // cancel() only returns once the server has stopped it, and a statement
  // that sleeps (delay(n)) is only stopped when the sleep ends. So cancel()
  // gets its own thread, the helper answers "Query cancelled" at once and
  // ends, which closes the connection; the server also ends the statement
  // of a client that has gone (status() then no longer lists it).
  static void stop(PrintWriter out, String message) {
    cancelled = true;
    Statement statement = running;
    if (statement != null) {
      Thread canceller = new Thread(() -> {
        try {
          statement.cancel();
        } catch (Throwable ignored) {
          // Already finished.
        }
      }, "virtuoso-cancel");
      canceller.setDaemon(true);
      canceller.start();
    }
    answer(out, error(message));
    try {
      // Time for the cancel request to reach the server.
      Thread.sleep(300);
    } catch (InterruptedException ignored) {
      // Ending anyway.
    }
    System.exit(0);
  }

  static void answer(PrintWriter out, Map<String, Object> result) {
    synchronized (LOCK) {
      if (answered) return;
      answered = true;
      out.println(Json.write(result));
      out.flush();
    }
  }

  static Map<String, Object> error(String message) {
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", false);
    result.put("error", message);
    return result;
  }

  static void closeQuietly() {
    Connection open = connection;
    connection = null;
    if (open != null) {
      try {
        open.close();
      } catch (Throwable ignored) {
        // Gone already.
      }
    }
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> handle(Map<String, Object> request) throws SQLException {
    String action = String.valueOf(request.get("action"));
    Map<String, Object> conn = (Map<String, Object>) request.getOrDefault("conn", Map.of());
    queryTimeout = Math.max(number(conn.get("queryTimeout"), 0), 0);
    connection = open(conn);
    switch (action) {
      case "test":
        return test();
      case "query":
        return query((List<Object>) request.getOrDefault("statements", List.of()), number(request.get("maxRows"), 10000));
      case "schema":
        return schema((List<Object>) request.getOrDefault("catalogs", List.of()), Boolean.TRUE.equals(request.get("system")));
      case "catalogs":
        return catalogs();
      default:
        return error("Unknown action " + action);
    }
  }

  static int number(Object value, int fallback) {
    return value instanceof Number ? ((Number) value).intValue() : fallback;
  }

  static String text(Map<String, Object> conn, String key, String fallback) {
    Object value = conn.get(key);
    String result = value == null ? "" : String.valueOf(value).trim();
    return result.isEmpty() ? fallback : result;
  }

  // jdbc:virtuoso://host:port[/ATTRIBUTE=value...]. No charset attribute:
  // with charset=UTF-8 the driver stores and reads NVARCHAR text twice
  // encoded; without it, text goes as the server's wide strings.
  static String url(Map<String, Object> conn) {
    StringBuilder url = new StringBuilder("jdbc:virtuoso://")
        .append(text(conn, "host", "localhost")).append(':').append(text(conn, "port", "1111"));
    for (String part : text(conn, "attributes", "").split(";")) {
      if (!part.trim().isEmpty()) url.append('/').append(part.trim());
    }
    return url.toString();
  }

  static Connection open(Map<String, Object> conn) throws SQLException {
    Driver driver;
    try {
      driver = (Driver) Class.forName(DRIVER_CLASS).getDeclaredConstructor().newInstance();
    } catch (ClassNotFoundException error) {
      throw new SQLException("The Virtuoso JDBC driver (" + DRIVER_CLASS + ") is not in the driver jar");
    } catch (ReflectiveOperationException error) {
      throw new SQLException("The Virtuoso JDBC driver could not be loaded: " + error);
    }
    Properties properties = new Properties();
    String user = text(conn, "user", "");
    if (!user.isEmpty()) properties.setProperty("user", user);
    Object password = conn.get("password");
    if (password != null && !String.valueOf(password).isEmpty()) properties.setProperty("password", String.valueOf(password));
    // The driver waits for ever for a port that takes the connection but
    // does not answer (such as the HTTP port, 8890): a timer ends the wait.
    String where = text(conn, "host", "localhost") + ":" + text(conn, "port", "1111");
    Thread timer = new Thread(() -> {
      try {
        Thread.sleep(CONNECT_TIMEOUT_SECONDS * 1000L);
      } catch (InterruptedException connected) {
        return;
      }
      stop(out, "Virtuoso at " + where + " did not answer the sign-in within " + CONNECT_TIMEOUT_SECONDS
          + " s: is this its SQL port (ServerPort, 1111 by default) and not its HTTP port (8890)?");
    }, "virtuoso-connect-timeout");
    timer.setDaemon(true);
    timer.start();
    Connection opened;
    try {
      opened = driver.connect(url(conn), properties);
    } finally {
      timer.interrupt();
    }
    if (opened == null) throw new SQLException("The driver did not accept the URL " + url(conn));
    // The catalog (qualifier) that one- and two-part names are looked up
    // in, like USE <catalog>.
    String catalog = text(conn, "catalog", "");
    if (!catalog.isEmpty()) {
      try {
        opened.setCatalog(catalog);
      } catch (SQLException error) {
        opened.close();
        throw error;
      }
    }
    return opened;
  }

  static Map<String, Object> test() throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    DatabaseMetaData meta = connection.getMetaData();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT sys_stat('st_dbms_ver'), sys_stat('st_dbms_name')")) {
      result.put("ok", rows.next());
      result.put("version", rows.getString(1));
      result.put("name", rows.getString(2));
    }
    result.put("catalog", connection.getCatalog());
    result.put("server", meta.getDatabaseProductName() + " " + meta.getDatabaseProductVersion());
    result.put("driver", meta.getDriverName() + " " + meta.getDriverVersion());
    result.put("java", System.getProperty("java.version"));
    return result;
  }

  // Runs the statements in order on one connection (auto-commit), and
  // answers with the last one's rows or update count.
  static Map<String, Object> query(List<Object> statements, int maxRows) throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("fields", List.of());
    result.put("rows", List.of());
    result.put("rowCount", 0);
    for (Object item : statements) {
      String sql = String.valueOf(item);
      if (cancelled) throw new SQLException("Query cancelled");
      try (Statement statement = connection.createStatement()) {
        statement.setMaxRows(maxRows + 1);
        running = statement;
        Thread watchdog = queryTimeout > 0 ? watchdog(out, queryTimeout) : null;
        boolean hasRows;
        try {
          hasRows = statement.execute(sql);
        } finally {
          if (watchdog != null) watchdog.interrupt();
        }
        result = new LinkedHashMap<>();
        result.put("ok", true);
        if (hasRows) {
          try (ResultSet rows = statement.getResultSet()) {
            readRows(rows, maxRows, result);
          }
        } else {
          result.put("fields", List.of());
          result.put("rows", List.of());
          result.put("rowCount", Math.max(statement.getUpdateCount(), 0));
        }
      } finally {
        running = null;
      }
    }
    if (cancelled) throw new SQLException("Query cancelled");
    return result;
  }

  // The query timeout. The driver's own Statement.setQueryTimeout is a
  // socket read timeout that breaks the connection and leaves the
  // statement to the server, so a timer ends it the way Stop does.
  static Thread watchdog(PrintWriter out, int seconds) {
    Thread timer = new Thread(() -> {
      try {
        Thread.sleep(seconds * 1000L);
      } catch (InterruptedException finished) {
        return;
      }
      stop(out, "Query timeout: the statement ran longer than " + seconds
          + " s, so it was cancelled and the connection closed");
    }, "virtuoso-timeout");
    timer.setDaemon(true);
    timer.start();
    return timer;
  }

  static void readRows(ResultSet rows, int maxRows, Map<String, Object> result) throws SQLException {
    ResultSetMetaData meta = rows.getMetaData();
    int count = meta.getColumnCount();
    List<Object> fields = new ArrayList<>();
    int[] types = new int[count];
    int[] scales = new int[count];
    int[] precisions = new int[count];
    for (int i = 1; i <= count; i++) {
      Map<String, Object> field = new LinkedHashMap<>();
      String label = meta.getColumnLabel(i);
      field.put("name", label == null || label.isEmpty() ? "column" + i : label);
      field.put("type", meta.getColumnType(i));
      field.put("typeName", meta.getColumnTypeName(i));
      fields.add(field);
      types[i - 1] = meta.getColumnType(i);
      try {
        scales[i - 1] = meta.getScale(i);
        precisions[i - 1] = meta.getPrecision(i);
      } catch (SQLException ignored) {
        scales[i - 1] = 0;
      }
      // Only a declared DECIMAL(p,s) keeps its scale.
      if (precisions[i - 1] <= 0 || precisions[i - 1] >= COMPUTED_PRECISION) scales[i - 1] = 0;
    }
    List<Object> data = new ArrayList<>();
    boolean truncated = false;
    while (rows.next()) {
      if (data.size() >= maxRows) {
        truncated = true;
        break;
      }
      List<Object> row = new ArrayList<>(count);
      for (int i = 1; i <= count; i++) row.add(value(rows, i, types[i - 1], scales[i - 1]));
      data.add(row);
    }
    result.put("fields", fields);
    result.put("rows", data);
    result.put("rowCount", data.size());
    result.put("truncated", truncated);
  }

  // A value as JSON can carry it without losing anything. The driver
  // reports BIGINT and the values of SPARQL results with the type code
  // OTHER, so most values are judged by the Java object they arrive as.
  static Object value(ResultSet rows, int i, int type, int scale) throws SQLException {
    switch (type) {
      case Types.LONGNVARCHAR:
      case Types.NCLOB:
        // Read wrongly by the driver: see LONG_NVARCHAR.
        rows.getObject(i);
        return rows.wasNull() ? null : LONG_NVARCHAR;
      case Types.LONGVARCHAR:
      case Types.CLOB: {
        String v = rows.getString(i);
        if (v != null && v.length() > MAX_TEXT_CHARS) return v.substring(0, MAX_TEXT_CHARS) + "... (" + v.length() + " characters)";
        return v;
      }
      case Types.BINARY:
      case Types.VARBINARY:
      case Types.LONGVARBINARY:
      case Types.BLOB: {
        Object v = rows.getObject(i);
        if (v == null) return null;
        byte[] bytes = v instanceof byte[] ? (byte[]) v : v instanceof Blob ? head((Blob) v) : rows.getBytes(i);
        return bytes == null ? null : hex(bytes);
      }
      case Types.DATE:
      case Types.TIME:
        return rows.getString(i);
      default:
        break;
    }
    Object v = rows.getObject(i);
    if (v == null) return null;
    if (v instanceof Short || v instanceof Integer || v instanceof Byte) return ((Number) v).intValue();
    if (v instanceof Long) {
      long n = (Long) v;
      return Math.abs(n) <= MAX_SAFE_INTEGER ? (Object) n : Long.toString(n);
    }
    if (v instanceof BigInteger) return exact(new BigDecimal((BigInteger) v), 0);
    if (v instanceof BigDecimal) return exact((BigDecimal) v, scale);
    if (v instanceof Float || v instanceof Double) {
      double d = ((Number) v).doubleValue();
      return Double.isNaN(d) || Double.isInfinite(d) ? Double.toString(d) : (Object) d;
    }
    if (v instanceof Boolean) return v;
    if (v instanceof byte[]) return hex((byte[]) v);
    if (v instanceof Timestamp) return timestamp((Timestamp) v);
    if (v instanceof java.util.Date) return v.toString();
    if (v instanceof Blob) {
      byte[] bytes = head((Blob) v);
      return bytes == null ? null : hex(bytes);
    }
    if (v instanceof Clob) {
      Clob c = (Clob) v;
      long length = c.length();
      String text = c.getSubString(1, (int) Math.min(length, MAX_TEXT_CHARS));
      return length > MAX_TEXT_CHARS ? text + "... (" + length + " characters)" : text;
    }
    // Strings, IRIs (VirtuosoExtendedString), RDF literals with a language
    // or a datatype (VirtuosoRdfBox) and anything else: their text.
    String text = v.toString();
    if (v.getClass().getName().startsWith("virtuoso.")) text = utf8(text);
    if (text.length() > MAX_TEXT_CHARS) return text.substring(0, MAX_TEXT_CHARS) + "... (" + text.length() + " characters)";
    return text;
  }

  // The driver hands RDF strings and IRIs that hold characters beyond ASCII
  // as their UTF-8 bytes, one character per byte ("cafÃ©" for "café").
  // Text whose characters are all bytes and that is valid UTF-8 with at
  // least one byte above 0x7F is read again as UTF-8; anything else stays.
  static String utf8(String text) {
    boolean high = false;
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if (c > 0xFF) return text;
      if (c >= 0x80) high = true;
    }
    if (!high) return text;
    try {
      return java.nio.charset.StandardCharsets.UTF_8.newDecoder()
        .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
        .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
        .decode(java.nio.ByteBuffer.wrap(text.getBytes(java.nio.charset.StandardCharsets.ISO_8859_1)))
        .toString();
    } catch (java.nio.charset.CharacterCodingException e) {
      return text;
    }
  }

  // DECIMAL(p,s) keeps its declared scale (Virtuoso sends 12.50 as 12.5);
  // a computed one (SUM of a view, AVG: precision 40) is sent as it comes.
  // A whole number that fits JavaScript's safe range is a number.
  static Object exact(BigDecimal v, int scale) {
    if (scale > 0 && v.scale() < scale) v = v.setScale(scale);
    if (v.scale() <= 0 && v.abs().compareTo(BigDecimal.valueOf(MAX_SAFE_INTEGER)) <= 0) return v.longValueExact();
    return v.toPlainString();
  }

  // 2026-01-02 03:04:05, with fractions only when there are some. Virtuoso's
  // driver gives the server's own wall-clock time, in no other time zone.
  static String timestamp(Timestamp v) {
    String text = v.toString();
    return text.endsWith(".0") ? text.substring(0, text.length() - 2) : text;
  }

  static byte[] head(Blob v) throws SQLException {
    long length = v.length();
    if (length == 0) return new byte[0];
    return v.getBytes(1, (int) Math.min(length, MAX_BINARY_BYTES + 1));
  }

  static String hex(byte[] bytes) {
    StringBuilder text = new StringBuilder("\\x");
    int shown = Math.min(bytes.length, MAX_BINARY_BYTES);
    for (int i = 0; i < shown; i++) text.append(String.format("%02x", bytes[i] & 0xff));
    if (bytes.length > MAX_BINARY_BYTES) text.append("...");
    return text.toString();
  }

  // The Data tree: the tables and views of the given catalogs (qualifiers),
  // by owner, from JDBC metadata. Virtuoso marks its own tables as SYSTEM
  // TABLE (DB.DBA.SYS_*, RDF_QUAD and the like); they are left out unless
  // `system` is set. Columns come from getColumns in their order; whether
  // a column takes NULL and is an IDENTITY column comes from DB.DBA.SYS_COLS
  // (the driver's NULLABLE and ORDINAL_POSITION are not reliable).
  static Map<String, Object> schema(List<Object> wanted, boolean system) throws SQLException {
    DatabaseMetaData meta = connection.getMetaData();
    List<String> catalogs = new ArrayList<>();
    boolean all = wanted.stream().anyMatch((name) -> "*".equals(String.valueOf(name)));
    if (all || wanted.isEmpty()) {
      try (ResultSet rows = meta.getCatalogs()) {
        while (rows.next()) catalogs.add(rows.getString(1));
      }
      if (!all) catalogs.retainAll(List.of(connection.getCatalog()));
    } else {
      for (Object name : wanted) catalogs.add(String.valueOf(name));
    }
    String[] types = system ? new String[] {"TABLE", "VIEW", "SYSTEM TABLE"} : new String[] {"TABLE", "VIEW"};
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    for (String catalog : catalogs) {
      try (ResultSet rows = meta.getTables(catalog, null, "%", types)) {
        while (rows.next()) {
          Map<String, Object> table = new LinkedHashMap<>();
          table.put("catalog", rows.getString("TABLE_CAT"));
          table.put("schema", rows.getString("TABLE_SCHEM"));
          table.put("name", rows.getString("TABLE_NAME"));
          table.put("type", rows.getString("TABLE_TYPE"));
          table.put("columns", new ArrayList<Object>());
          tables.put(key(rows.getString("TABLE_CAT"), rows.getString("TABLE_SCHEM"), rows.getString("TABLE_NAME")), table);
        }
      }
    }
    Map<String, String[]> facts = columnFacts(catalogs);
    for (String catalog : catalogs) {
      try (ResultSet rows = meta.getColumns(catalog, null, "%", "%")) {
        while (rows.next()) {
          String tableKey = key(rows.getString("TABLE_CAT"), rows.getString("TABLE_SCHEM"), rows.getString("TABLE_NAME"));
          Map<String, Object> table = tables.get(tableKey);
          if (table == null) continue;
          @SuppressWarnings("unchecked")
          List<Object> columns = (List<Object>) table.get("columns");
          String name = rows.getString("COLUMN_NAME");
          Map<String, Object> column = new LinkedHashMap<>();
          column.put("name", name);
          column.put("typeName", rows.getString("TYPE_NAME"));
          column.put("dataType", rows.getInt("DATA_TYPE"));
          column.put("size", rows.getInt("COLUMN_SIZE"));
          int digits = rows.getInt("DECIMAL_DIGITS");
          column.put("digits", rows.wasNull() ? null : digits);
          column.put("position", columns.size() + 1);
          String[] fact = facts.get(tableKey + "." + name);
          // SYS_COLS: COL_NULLABLE 1 is NOT NULL; COL_CHECK holds I for an
          // IDENTITY column. Views are not in SYS_COLS.
          column.put("nullable", fact == null || !"1".equals(fact[0]));
          column.put("autoincrement", fact != null && fact[1] != null && fact[1].contains("I"));
          column.put("default", rows.getString("COLUMN_DEF"));
          columns.add(column);
        }
      }
    }
    List<Object> primary = new ArrayList<>();
    List<Object> foreign = new ArrayList<>();
    for (Map<String, Object> table : tables.values()) {
      if (!"TABLE".equals(table.get("type"))) continue;
      String catalog = (String) table.get("catalog");
      String schema = (String) table.get("schema");
      String name = (String) table.get("name");
      try (ResultSet rows = meta.getPrimaryKeys(catalog, schema, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("catalog", catalog);
          key.put("schema", schema);
          key.put("table", name);
          key.put("column", rows.getString("COLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          primary.add(key);
        }
      }
      try (ResultSet rows = meta.getImportedKeys(catalog, schema, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("catalog", catalog);
          key.put("schema", schema);
          key.put("table", name);
          key.put("column", rows.getString("FKCOLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          key.put("name", rows.getString("FK_NAME"));
          key.put("refCatalog", rows.getString("PKTABLE_CAT"));
          key.put("refSchema", rows.getString("PKTABLE_SCHEM"));
          key.put("refTable", rows.getString("PKTABLE_NAME"));
          key.put("refColumn", rows.getString("PKCOLUMN_NAME"));
          foreign.add(key);
        }
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("catalog", connection.getCatalog());
    result.put("catalogs", new ArrayList<Object>(catalogs));
    result.put("tables", new ArrayList<Object>(tables.values()));
    result.put("primaryKeys", primary);
    result.put("foreignKeys", foreign);
    return result;
  }

  static String key(String catalog, String schema, String name) {
    return catalog + "." + schema + "." + name;
  }

  // "catalog.owner.table.column" -> { COL_NULLABLE, COL_CHECK }. A user who
  // may not read DB.DBA.SYS_COLS gets every column as nullable.
  static Map<String, String[]> columnFacts(List<String> catalogs) {
    Map<String, String[]> facts = new HashMap<>();
    String sql = "SELECT \"TABLE\", \"COLUMN\", COL_NULLABLE, COL_CHECK FROM DB.DBA.SYS_COLS WHERE name_part(\"TABLE\", 0) = ?";
    for (String catalog : catalogs) {
      try (PreparedStatement statement = connection.prepareStatement(sql)) {
        statement.setString(1, catalog);
        try (ResultSet rows = statement.executeQuery()) {
          while (rows.next()) {
            facts.put(rows.getString(1) + "." + rows.getString(2), new String[] {rows.getString(3), rows.getString(4)});
          }
        }
      } catch (SQLException ignored) {
        // Not allowed to read it: nullability and IDENTITY stay unknown.
      }
    }
    return facts;
  }

  // The catalogs (qualifiers) of the server, for the form's picker.
  static Map<String, Object> catalogs() throws SQLException {
    List<Object> names = new ArrayList<>();
    try (ResultSet rows = connection.getMetaData().getCatalogs()) {
      while (rows.next()) names.add(rows.getString(1));
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("catalogs", names);
    return result;
  }

  // The message and SQLState of each exception in the chain, once.
  static String describe(SQLException error) {
    StringBuilder text = new StringBuilder();
    Set<String> seen = new HashSet<>();
    for (SQLException e = error; e != null; e = e.getNextException()) {
      String line = e.getMessage() + (e.getSQLState() != null ? " (SQLState " + e.getSQLState() + ")" : "");
      if (seen.add(line)) {
        if (text.length() > 0) text.append('\n');
        text.append(line);
      }
      if (seen.size() > 5) break;
    }
    return text.toString();
  }

  // A small JSON reader and writer: the helper has no dependencies.
  static final class Json {
    private final String text;
    private int at;

    private Json(String text) {
      this.text = text;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> parseObject(String text) {
      Json json = new Json(text);
      Object value = json.read();
      json.space();
      if (json.at != text.length()) throw new IllegalArgumentException("extra text at " + json.at);
      if (!(value instanceof Map)) throw new IllegalArgumentException("not an object");
      return (Map<String, Object>) value;
    }

    private void space() {
      while (at < text.length() && Character.isWhitespace(text.charAt(at))) at++;
    }

    private Object read() {
      space();
      if (at >= text.length()) throw new IllegalArgumentException("unexpected end");
      char c = text.charAt(at);
      if (c == '{') {
        at++;
        Map<String, Object> map = new LinkedHashMap<>();
        space();
        if (text.charAt(at) == '}') {
          at++;
          return map;
        }
        while (true) {
          space();
          String key = string();
          space();
          expect(':');
          map.put(key, read());
          space();
          if (text.charAt(at) == ',') {
            at++;
          } else {
            expect('}');
            return map;
          }
        }
      }
      if (c == '[') {
        at++;
        List<Object> list = new ArrayList<>();
        space();
        if (text.charAt(at) == ']') {
          at++;
          return list;
        }
        while (true) {
          list.add(read());
          space();
          if (text.charAt(at) == ',') {
            at++;
          } else {
            expect(']');
            return list;
          }
        }
      }
      if (c == '"') return string();
      if (text.startsWith("true", at)) {
        at += 4;
        return Boolean.TRUE;
      }
      if (text.startsWith("false", at)) {
        at += 5;
        return Boolean.FALSE;
      }
      if (text.startsWith("null", at)) {
        at += 4;
        return null;
      }
      int start = at;
      while (at < text.length() && "+-0123456789.eE".indexOf(text.charAt(at)) >= 0) at++;
      if (start == at) throw new IllegalArgumentException("unexpected " + c + " at " + at);
      String number = text.substring(start, at);
      if (number.matches("-?\\d+")) {
        long v = Long.parseLong(number);
        return v >= Integer.MIN_VALUE && v <= Integer.MAX_VALUE ? (Object) (int) v : (Object) v;
      }
      return Double.parseDouble(number);
    }

    private void expect(char c) {
      if (at >= text.length() || text.charAt(at) != c) throw new IllegalArgumentException("expected " + c + " at " + at);
      at++;
    }

    private String string() {
      expect('"');
      StringBuilder out = new StringBuilder();
      while (true) {
        char c = text.charAt(at++);
        if (c == '"') return out.toString();
        if (c != '\\') {
          out.append(c);
          continue;
        }
        char e = text.charAt(at++);
        switch (e) {
          case 'n': out.append('\n'); break;
          case 't': out.append('\t'); break;
          case 'r': out.append('\r'); break;
          case 'b': out.append('\b'); break;
          case 'f': out.append('\f'); break;
          case 'u':
            out.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
            at += 4;
            break;
          default: out.append(e);
        }
      }
    }

    static String write(Object value) {
      StringBuilder out = new StringBuilder();
      write(value, out);
      return out.toString();
    }

    @SuppressWarnings("unchecked")
    private static void write(Object value, StringBuilder out) {
      if (value == null) {
        out.append("null");
      } else if (value instanceof String) {
        quote((String) value, out);
      } else if (value instanceof Boolean || value instanceof Integer || value instanceof Long) {
        out.append(value);
      } else if (value instanceof Double) {
        double d = (Double) value;
        if (Double.isNaN(d) || Double.isInfinite(d)) quote(Double.toString(d), out);
        else if (d == Math.rint(d) && Math.abs(d) < 1e15) out.append((long) d);
        else out.append(d);
      } else if (value instanceof Map) {
        out.append('{');
        boolean first = true;
        for (Map.Entry<String, Object> entry : ((Map<String, Object>) value).entrySet()) {
          if (!first) out.append(',');
          first = false;
          quote(entry.getKey(), out);
          out.append(':');
          write(entry.getValue(), out);
        }
        out.append('}');
      } else if (value instanceof List) {
        out.append('[');
        boolean first = true;
        for (Object item : (List<Object>) value) {
          if (!first) out.append(',');
          first = false;
          write(item, out);
        }
        out.append(']');
      } else {
        quote(String.valueOf(value), out);
      }
    }

    private static void quote(String text, StringBuilder out) {
      out.append('"');
      for (int i = 0; i < text.length(); i++) {
        char c = text.charAt(i);
        switch (c) {
          case '"': out.append("\\\""); break;
          case '\\': out.append("\\\\"); break;
          case '\n': out.append("\\n"); break;
          case '\r': out.append("\\r"); break;
          case '\t': out.append("\\t"); break;
          default:
            if (c < 0x20 || c == 0x2028 || c == 0x2029) out.append(String.format("\\u%04x", (int) c));
            else out.append(c);
        }
      }
      out.append('"');
    }
  }
}
