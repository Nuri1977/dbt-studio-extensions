// The Java half of the SnappyData extension of Rosetta DBT Studio
// (Apache-2.0, like the SnappyData client it runs with).
//
// SnappyData (later sold as TIBCO ComputeDB) answers JDBC clients on its
// Thrift client port (1527 by default), a protocol only SnappyData's own
// JDBC client speaks, so main.js runs this small program with the user's
// Java for each request:
//
//   java --add-opens ... -cp snappydata-helper.jar:<client jars> studio.snappydata.SnappyDataHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema" | "schemas",
//                 "conn": {"host", "port", "user", "password", "schema",
//                          "loadBalance", "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
//
// The SnappyData client prints notices of its own (its log4j profile, and
// more) on standard output, so the answer goes to the real standard output
// and System.out is pointed at standard error before the client loads.
package studio.snappydata;

import java.io.BufferedReader;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Clob;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

public final class SnappyDataHelper {
  // Schemas SnappyData keeps for itself (its store's catalog and the Hive
  // metastore its Spark catalog lives in).
  static final Set<String> SYSTEM_SCHEMAS = new HashSet<>(List.of(
      "SYS", "SYSCAT", "SYSCS_DIAG", "SYSCS_UTIL", "SYSFUN", "SYSIBM", "SYSPROC", "SYSSTAT", "NULLID", "SQLJ",
      "SNAPPY_HIVE_METASTORE"));
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile boolean cancelled;
  private static volatile boolean answered;
  // Seconds; 0 is none. Statements the store runs itself (row tables, the
  // catalog) end when they run longer; queries run by the Spark engine do
  // not heed it.
  private static int queryTimeout;

  private SnappyDataHelper() {}

  public static void main(String[] args) throws Exception {
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    PrintWriter out = new PrintWriter(
        new OutputStreamWriter(new FileOutputStream(FileDescriptor.out), StandardCharsets.UTF_8), false);
    System.setOut(System.err);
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
    }, "snappydata-request");
    work.setDaemon(true);
    work.start();
    // Later lines: a cancel. End of input: Studio is gone, so stop too.
    String line;
    while ((line = in.readLine()) != null) {
      if (line.contains("\"cancel\"")) {
        stop(out);
        return;
      }
    }
    if (!answered) stop(out);
  }

  // Stop: Statement.cancel, which ends a statement the store runs itself
  // (row tables, the catalog: SQLState XCL56), then the answer "Query
  // cancelled" and the end of the program, which closes the connection. A
  // query the Spark engine runs (column tables, most SELECTs) does not heed
  // the cancel and runs on in the cluster until it ends.
  static void stop(PrintWriter out) {
    cancel();
    answer(out, error("Query cancelled"));
    try {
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

  static void cancel() {
    cancelled = true;
    Statement statement = running;
    if (statement != null) {
      try {
        statement.cancel();
      } catch (Throwable ignored) {
        // Already finished, or the connection is gone.
      }
    }
    // Closing may wait for the running statement, so it gets its own thread.
    Thread closer = new Thread(SnappyDataHelper::closeQuietly, "snappydata-close");
    closer.setDaemon(true);
    closer.start();
  }

  static void closeQuietly() {
    Connection open = connection;
    connection = null;
    if (open != null) {
      try {
        open.close();
      } catch (Throwable ignored) {
        // A connection with a running statement may refuse to close politely.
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
        return schema();
      case "schemas":
        return schemas();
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

  // One cluster, no database name: jdbc:snappydata://host:port/
  static String url(Map<String, Object> conn) {
    return "jdbc:snappydata://" + text(conn, "host", "localhost") + ":" + text(conn, "port", "1527") + "/";
  }

  static Properties properties(Map<String, Object> conn) {
    Properties properties = new Properties();
    String user = text(conn, "user", "");
    if (!user.isEmpty()) properties.setProperty("user", user);
    Object password = conn.get("password");
    if (password != null && !String.valueOf(password).isEmpty()) properties.setProperty("password", String.valueOf(password));
    // With load balancing the server named here hands the client to the
    // least loaded server, by the host name that server gives for clients;
    // behind Docker or NAT that name is often not reachable, so it is off
    // unless the connection turns it on.
    properties.setProperty("load-balance", Boolean.TRUE.equals(conn.get("loadBalance")) ? "true" : "false");
    return properties;
  }

  static Connection open(Map<String, Object> conn) throws SQLException {
    try {
      Class.forName("io.snappydata.jdbc.ClientDriver");
    } catch (ClassNotFoundException error) {
      throw new SQLException("The SnappyData JDBC client jars are missing next to the helper");
    }
    DriverManager.setLoginTimeout(30);
    Connection opened = DriverManager.getConnection(url(conn), properties(conn));
    String schema = text(conn, "schema", "");
    if (!schema.isEmpty()) {
      try (Statement statement = opened.createStatement()) {
        statement.execute("SET SCHEMA \"" + schema.replace("\"", "\"\"") + "\"");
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
        ResultSet rows = statement.executeQuery("VALUES 1")) {
      rows.next();
      result.put("ok", rows.getInt(1) == 1);
    }
    List<Object> members = new ArrayList<>();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT KIND, STATUS FROM SYS.MEMBERS")) {
      while (rows.next()) members.add(rows.getString(1) + " " + rows.getString(2));
    } catch (SQLException ignored) {
      // Only for the answer's detail.
    }
    result.put("members", members);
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
        if (queryTimeout > 0) statement.setQueryTimeout(queryTimeout);
        running = statement;
        boolean hasRows = statement.execute(sql);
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

  static void readRows(ResultSet rows, int maxRows, Map<String, Object> result) throws SQLException {
    ResultSetMetaData meta = rows.getMetaData();
    int count = meta.getColumnCount();
    List<Object> fields = new ArrayList<>();
    int[] types = new int[count];
    for (int i = 1; i <= count; i++) {
      Map<String, Object> field = new LinkedHashMap<>();
      field.put("name", meta.getColumnLabel(i));
      field.put("type", meta.getColumnType(i));
      field.put("typeName", meta.getColumnTypeName(i));
      fields.add(field);
      types[i - 1] = meta.getColumnType(i);
    }
    List<Object> data = new ArrayList<>();
    boolean truncated = false;
    while (rows.next()) {
      if (data.size() >= maxRows) {
        truncated = true;
        break;
      }
      List<Object> row = new ArrayList<>(count);
      for (int i = 1; i <= count; i++) row.add(value(rows, i, types[i - 1]));
      data.add(row);
    }
    result.put("fields", fields);
    result.put("rows", data);
    result.put("rowCount", data.size());
    result.put("truncated", truncated);
  }

  // A value as JSON can carry it without losing anything.
  static Object value(ResultSet rows, int i, int type) throws SQLException {
    switch (type) {
      case Types.TINYINT:
      case Types.SMALLINT:
      case Types.INTEGER: {
        int v = rows.getInt(i);
        return rows.wasNull() ? null : v;
      }
      case Types.BIGINT: {
        long v = rows.getLong(i);
        if (rows.wasNull()) return null;
        return Math.abs(v) <= MAX_SAFE_INTEGER ? (Object) v : Long.toString(v);
      }
      case Types.DECIMAL:
      case Types.NUMERIC: {
        BigDecimal v = rows.getBigDecimal(i);
        return v == null ? null : v.toPlainString();
      }
      case Types.REAL:
      case Types.FLOAT:
      case Types.DOUBLE: {
        double v = rows.getDouble(i);
        return rows.wasNull() ? null : v;
      }
      case Types.BOOLEAN:
      case Types.BIT: {
        boolean v = rows.getBoolean(i);
        return rows.wasNull() ? null : v;
      }
      case Types.BINARY:
      case Types.VARBINARY:
      case Types.LONGVARBINARY:
      case Types.BLOB: {
        byte[] v = type == Types.BLOB ? blob(rows, i) : rows.getBytes(i);
        return v == null ? null : hex(v);
      }
      case Types.CLOB: {
        // Spark's STRING columns come as CLOB.
        Clob v = rows.getClob(i);
        if (v == null) return null;
        long length = v.length();
        String head = v.getSubString(1, (int) Math.min(length, MAX_TEXT_CHARS));
        return length > MAX_TEXT_CHARS ? head + "... (" + length + " characters)" : head;
      }
      default: {
        String v = rows.getString(i);
        return v;
      }
    }
  }

  static byte[] blob(ResultSet rows, int i) throws SQLException {
    java.sql.Blob v = rows.getBlob(i);
    if (v == null) return null;
    long length = v.length();
    return v.getBytes(1, (int) Math.min(length, MAX_BINARY_BYTES + 1));
  }

  static String hex(byte[] bytes) {
    StringBuilder text = new StringBuilder("\\x");
    int shown = Math.min(bytes.length, MAX_BINARY_BYTES);
    for (int i = 0; i < shown; i++) text.append(String.format("%02x", bytes[i] & 0xff));
    if (bytes.length > MAX_BINARY_BYTES) text.append("...");
    return text.toString();
  }

  // The Data tree: row, column and other tables and views of the user
  // schemas, their columns, primary keys and foreign keys, from JDBC
  // metadata. SnappyData's table types are ROW TABLE, COLUMN TABLE,
  // EXTERNAL TABLE, SAMPLE TABLE, STREAM TABLE, TOPK TABLE, VIEW, SYNONYM
  // and more; SYSTEM TABLE is left out.
  static Map<String, Object> schema() throws SQLException {
    DatabaseMetaData meta = connection.getMetaData();
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    try (ResultSet rows = meta.getTables(null, null, "%", null)) {
      while (rows.next()) {
        String schema = rows.getString("TABLE_SCHEM");
        String type = rows.getString("TABLE_TYPE");
        if (SYSTEM_SCHEMAS.contains(schema) || "SYSTEM TABLE".equals(type)) continue;
        Map<String, Object> table = new LinkedHashMap<>();
        table.put("schema", schema);
        table.put("name", rows.getString("TABLE_NAME"));
        table.put("type", type);
        table.put("columns", new ArrayList<Object>());
        tables.put(schema + "." + rows.getString("TABLE_NAME"), table);
      }
    }
    try (ResultSet rows = meta.getColumns(null, null, "%", "%")) {
      while (rows.next()) {
        Map<String, Object> table = tables.get(rows.getString("TABLE_SCHEM") + "." + rows.getString("TABLE_NAME"));
        if (table == null) continue;
        Map<String, Object> column = new LinkedHashMap<>();
        column.put("name", rows.getString("COLUMN_NAME"));
        column.put("typeName", rows.getString("TYPE_NAME"));
        column.put("dataType", rows.getInt("DATA_TYPE"));
        column.put("size", rows.getInt("COLUMN_SIZE"));
        int digits = rows.getInt("DECIMAL_DIGITS");
        column.put("digits", rows.wasNull() ? null : digits);
        column.put("position", rows.getInt("ORDINAL_POSITION"));
        column.put("nullable", "YES".equals(rows.getString("IS_NULLABLE")));
        column.put("autoincrement", "YES".equals(rows.getString("IS_AUTOINCREMENT")));
        column.put("default", rows.getString("COLUMN_DEF"));
        @SuppressWarnings("unchecked")
        List<Object> columns = (List<Object>) table.get("columns");
        columns.add(column);
      }
    }
    List<Object> primary = new ArrayList<>();
    List<Object> foreign = new ArrayList<>();
    for (Map<String, Object> table : tables.values()) {
      if ("VIEW".equals(table.get("type"))) continue;
      String schema = (String) table.get("schema");
      String name = (String) table.get("name");
      try (ResultSet rows = meta.getPrimaryKeys(null, schema, name)) {
        while (rows.next()) {
          // A column table's own row id is no column of the table.
          if (String.valueOf(rows.getString("COLUMN_NAME")).startsWith("SNAPPYDATA_INTERNAL")) continue;
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("schema", schema);
          key.put("table", name);
          key.put("column", rows.getString("COLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          primary.add(key);
        }
      } catch (SQLException ignored) {
        // A table kind without keys.
      }
      try (ResultSet rows = meta.getImportedKeys(null, schema, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("schema", schema);
          key.put("table", name);
          key.put("column", rows.getString("FKCOLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          key.put("name", rows.getString("FK_NAME"));
          key.put("refSchema", rows.getString("PKTABLE_SCHEM"));
          key.put("refTable", rows.getString("PKTABLE_NAME"));
          key.put("refColumn", rows.getString("PKCOLUMN_NAME"));
          foreign.add(key);
        }
      } catch (SQLException ignored) {
        // A table kind without keys.
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("tables", new ArrayList<Object>(tables.values()));
    result.put("primaryKeys", primary);
    result.put("foreignKeys", foreign);
    return result;
  }

  static Map<String, Object> schemas() throws SQLException {
    List<Object> names = new ArrayList<>();
    try (ResultSet rows = connection.getMetaData().getSchemas()) {
      while (rows.next()) {
        String schema = rows.getString("TABLE_SCHEM");
        if (!SYSTEM_SCHEMAS.contains(schema)) names.add(schema);
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("schemas", names);
    return result;
  }

  // A message from the Spark engine carries the remote stack trace ("\tat
  // Remote Member ... in ..."): only the lines before it are kept, at most 20.
  static String withoutStack(String message) {
    StringBuilder text = new StringBuilder();
    int kept = 0;
    for (String line : message.split("\r?\n")) {
      if (line.matches("^\\s+at .*") || kept >= 20) break;
      if (text.length() > 0) text.append('\n');
      text.append(line);
      kept++;
    }
    return text.toString();
  }

  // The message and SQLState of each exception in the chain, once.
  // SnappyData's messages start with "(SQLState=... Severity=...) (Server=...
  // Thread=...)", which is dropped: the SQLState is added at the end.
  static String describe(SQLException error) {
    StringBuilder text = new StringBuilder();
    Set<String> seen = new HashSet<>();
    for (SQLException e = error; e != null; e = e.getNextException()) {
      String message = withoutStack(String.valueOf(e.getMessage()))
          .replaceFirst("^\\(SQLState=[^)]*\\)\\s*", "")
          .replaceFirst("^\\(Server=[^)]*\\)\\s*", "")
          .trim();
      String line = message + (e.getSQLState() != null ? " (SQLState " + e.getSQLState() + ")" : "");
      if (seen.add(line)) {
        if (text.length() > 0) text.append('\n');
        text.append(line);
      }
      if (seen.size() > 5) break;
    }
    // A failed connection is "No current connection" with the reason (such
    // as java.net.ConnectException: Connection refused) only in its causes.
    Throwable root = null;
    for (Throwable t = error.getCause(); t != null && t != t.getCause(); t = t.getCause()) root = t;
    if (root != null && !(root instanceof SQLException)) {
      String line = root.getClass().getName() + ": " + root.getMessage();
      if (seen.add(line)) text.append('\n').append("Caused by ").append(line);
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
