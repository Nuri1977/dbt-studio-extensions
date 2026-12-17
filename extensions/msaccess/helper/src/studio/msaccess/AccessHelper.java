// The Java half of the Microsoft Access extension of Rosetta DBT Studio
// (Apache-2.0, like UCanAccess, Jackcess and HSQLDB it runs with).
//
// An Access file (.accdb, .mdb) is read and written by UCanAccess, a pure
// Java JDBC driver: Jackcess reads the file, and HSQLDB runs the SQL on a
// copy of its tables that UCanAccess keeps in memory (or in temporary files)
// and writes changes back to the file. There is no Access driver for Node,
// so main.js runs this small program with the user's Java for each request:
//
//   java -cp msaccess-helper.jar:ucanaccess.jar:jackcess.jar:... studio.msaccess.AccessHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema",
//                 "conn": {"file", "password", "readOnly", "create",
//                          "diskMirror", "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
package studio.msaccess;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Blob;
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
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

public final class AccessHelper {
  // UCanAccess shows every table and query in this one schema.
  static final String SCHEMA = "PUBLIC";
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;
  // After Stop, how long a statement may take to finish its rollback (or a
  // write to the file it had started) before the program ends anyway.
  static final long STOP_GRACE_MS = 4000;

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile Thread work;
  private static volatile boolean cancelled;
  private static volatile boolean answered;
  // Seconds; 0 is none. HSQLDB ends a statement that runs longer.
  private static int queryTimeout;
  // The answers go to the real standard output; everything else printed by
  // the libraries goes to standard error, so it can never break the JSON.
  private static PrintStream answers;

  private AccessHelper() {}

  public static void main(String[] args) throws Exception {
    answers = System.out;
    System.setOut(System.err);
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    PrintWriter out = new PrintWriter(new OutputStreamWriter(answers, StandardCharsets.UTF_8), false);
    String first = in.readLine();
    if (first == null) return;
    Map<String, Object> request;
    try {
      request = Json.parseObject(first);
    } catch (RuntimeException error) {
      answer(out, error("The request is not valid JSON: " + error.getMessage()));
      return;
    }
    work = new Thread(() -> {
      Map<String, Object> result;
      try {
        result = handle(request);
      } catch (SQLException error) {
        result = error(cancelled ? "Query cancelled" : describe(error));
      } catch (Throwable error) {
        result = error(cancelled ? "Query cancelled" : describe(error));
      } finally {
        closeQuietly();
      }
      answer(out, result);
      System.exit(0);
    }, "msaccess-request");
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

  // Stop: Statement.cancel (HSQLDB ends the running statement and rolls it
  // back), the answer "Query cancelled" at once, then the end of the
  // program. It waits a few seconds for the statement to end first, so a
  // statement that was already writing its changes to the Access file
  // finishes that write instead of being cut off in the middle of it.
  static void stop(PrintWriter out) {
    cancelled = true;
    Statement statement = running;
    if (statement != null) {
      try {
        statement.cancel();
      } catch (Throwable ignored) {
        // Already finished.
      }
    }
    answer(out, error("Query cancelled"));
    Thread request = work;
    if (request != null) {
      try {
        request.join(STOP_GRACE_MS);
      } catch (InterruptedException ignored) {
        // Ending anyway.
      }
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
        // Nothing more to do.
      }
    }
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> handle(Map<String, Object> request) throws Exception {
    String action = String.valueOf(request.get("action"));
    Map<String, Object> conn = (Map<String, Object>) request.getOrDefault("conn", Map.of());
    queryTimeout = Math.max(number(conn.get("queryTimeout"), 0), 0);
    connection = open(conn);
    switch (action) {
      case "test":
        return test(conn);
      case "query":
        return query((List<Object>) request.getOrDefault("statements", List.of()), number(request.get("maxRows"), 10000));
      case "schema":
        return schema();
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

  static boolean flag(Map<String, Object> conn, String key) {
    return Boolean.TRUE.equals(conn.get(key));
  }

  // The kind of file by its name: .mdb and .mde are the Access 2000-2003
  // format, the others the Access 2007 and later format.
  static boolean isMdb(File file) {
    String name = file.getName().toLowerCase(Locale.ROOT);
    return name.endsWith(".mdb") || name.endsWith(".mde");
  }

  static Connection open(Map<String, Object> conn) throws SQLException {
    try {
      Class.forName("net.ucanaccess.jdbc.UcanaccessDriver");
    } catch (ClassNotFoundException error) {
      throw new SQLException("ucanaccess.jar is missing next to the helper");
    }
    String path = text(conn, "file", "");
    if (path.isEmpty()) throw new SQLException("No Access file was given");
    // A ; would add UCanAccess properties to the URL.
    if (path.indexOf(';') >= 0) throw new SQLException("The file path must not contain a ;");
    File file = new File(path).getAbsoluteFile();
    boolean readOnly = flag(conn, "readOnly");
    Properties properties = new Properties();
    // Tables and queries in the one schema PUBLIC (else no schema at all).
    properties.setProperty("showSchema", "true");
    // Let go of the file as soon as the connection is closed.
    properties.setProperty("immediatelyReleaseResources", "true");
    properties.setProperty("memory", flag(conn, "diskMirror") ? "false" : "true");
    Object password = conn.get("password");
    if (password != null && !String.valueOf(password).isEmpty()) properties.setProperty("password", String.valueOf(password));
    if (file.isDirectory()) throw new SQLException("Not an Access file but a folder: " + file);
    if (!file.exists()) {
      if (!flag(conn, "create")) throw new SQLException("No Access file at " + file);
      if (readOnly) throw new SQLException("A new file cannot be made read-only: untick \"Open read-only\" to create " + file);
      File folder = file.getParentFile();
      if (folder == null || !folder.isDirectory()) throw new SQLException("The folder of the new file does not exist: " + folder);
      // UCanAccess makes an empty file in this format when there is none.
      properties.setProperty("newDatabaseVersion", isMdb(file) ? "V2000" : "V2010");
    } else if (!file.canRead()) {
      throw new SQLException("The file cannot be read (no permission): " + file);
    } else if (!readOnly && !file.canWrite()) {
      throw new SQLException("The file is read-only for this user: tick \"Open read-only\" to open it anyway: " + file);
    }
    if (readOnly) properties.setProperty("jackcessOpener", ReadOnlyOpener.class.getName());
    Connection opened = DriverManager.getConnection("jdbc:ucanaccess://" + file.getPath(), properties);
    // Read-only: the file is opened read-only, and HSQLDB refuses every
    // change ("read-only SQL-transaction") before it gets near the file.
    if (readOnly) opened.setReadOnly(true);
    return opened;
  }

  // Test Connection: the file opens (with the password), and its tables
  // and queries are counted.
  static Map<String, Object> test(Map<String, Object> conn) throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    DatabaseMetaData meta = connection.getMetaData();
    int tables = 0;
    int views = 0;
    try (ResultSet rows = meta.getTables(null, null, "%", new String[] {"TABLE", "VIEW"})) {
      while (rows.next()) {
        if ("VIEW".equals(rows.getString("TABLE_TYPE"))) views++;
        else tables++;
      }
    }
    result.put("ok", true);
    result.put("server", meta.getDatabaseProductName() + " " + meta.getDatabaseProductVersion());
    result.put("driver", meta.getDriverName() + " " + meta.getDriverVersion());
    result.put("java", System.getProperty("java.version"));
    result.put("tables", tables);
    result.put("views", views);
    result.put("readOnly", flag(conn, "readOnly"));
    return result;
  }

  // Runs the statements in order on one connection (auto-commit: each
  // change is written to the file when its statement ends), and answers
  // with the last one's rows or update count.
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
      case Types.TIMESTAMP:
      case Types.TIMESTAMP_WITH_TIMEZONE:
      case Types.TIME: {
        // 2026-01-10 00:00:00.000000 is shown as 2026-01-10 00:00:00.
        String v = rows.getString(i);
        return v == null ? null : v.replaceFirst("\\.0+$", "");
      }
      case Types.BINARY:
      case Types.VARBINARY:
      case Types.LONGVARBINARY:
      case Types.BLOB: {
        byte[] v = type == Types.BLOB ? blob(rows, i) : rows.getBytes(i);
        return v == null ? null : hex(v);
      }
      case Types.CLOB: {
        Clob v = rows.getClob(i);
        if (v == null) return null;
        long length = v.length();
        String head = v.getSubString(1, (int) Math.min(length, MAX_TEXT_CHARS));
        return length > MAX_TEXT_CHARS ? head + "... (" + length + " characters)" : head;
      }
      case Types.VARCHAR:
      case Types.CHAR:
      case Types.LONGVARCHAR:
      case Types.DATE:
        return rows.getString(i);
      default: {
        // Attachments and multi-value fields come as objects: their text.
        Object v = rows.getObject(i);
        if (v == null) return null;
        if (v instanceof Object[]) return java.util.Arrays.deepToString((Object[]) v);
        return String.valueOf(v);
      }
    }
  }

  static byte[] blob(ResultSet rows, int i) throws SQLException {
    Blob v = rows.getBlob(i);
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

  // The Data tree: the file's tables and its select queries (as views),
  // their columns with the Access type (UCanAccess's ORIGINAL_TYPE, such as
  // COUNTER, TEXT, MONEY), primary keys and foreign keys (relationships).
  static Map<String, Object> schema() throws SQLException {
    DatabaseMetaData meta = connection.getMetaData();
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    try (ResultSet rows = meta.getTables(null, null, "%", new String[] {"TABLE", "VIEW"})) {
      while (rows.next()) {
        Map<String, Object> table = new LinkedHashMap<>();
        String name = rows.getString("TABLE_NAME");
        table.put("schema", SCHEMA);
        table.put("name", name);
        table.put("type", rows.getString("TABLE_TYPE"));
        table.put("columns", new ArrayList<Object>());
        tables.put(name, table);
      }
    }
    try (ResultSet rows = meta.getColumns(null, null, "%", "%")) {
      boolean hasOriginal = hasColumn(rows, "ORIGINAL_TYPE");
      while (rows.next()) {
        Map<String, Object> table = tables.get(rows.getString("TABLE_NAME"));
        if (table == null) continue;
        Map<String, Object> column = new LinkedHashMap<>();
        column.put("name", rows.getString("COLUMN_NAME"));
        column.put("typeName", rows.getString("TYPE_NAME"));
        column.put("accessType", hasOriginal ? rows.getString("ORIGINAL_TYPE") : null);
        column.put("dataType", rows.getInt("DATA_TYPE"));
        column.put("size", rows.getInt("COLUMN_SIZE"));
        int digits = rows.getInt("DECIMAL_DIGITS");
        column.put("digits", rows.wasNull() ? null : digits);
        column.put("position", rows.getInt("ORDINAL_POSITION"));
        column.put("nullable", !"NO".equals(rows.getString("IS_NULLABLE")));
        column.put("autoincrement", "YES".equals(String.valueOf(rows.getString("IS_AUTOINCREMENT")).trim()));
        column.put("default", rows.getString("COLUMN_DEF"));
        @SuppressWarnings("unchecked")
        List<Object> columns = (List<Object>) table.get("columns");
        columns.add(column);
      }
    }
    List<Object> primary = new ArrayList<>();
    List<Object> foreign = new ArrayList<>();
    for (Map<String, Object> table : tables.values()) {
      if (!"TABLE".equals(table.get("type"))) continue;
      String name = (String) table.get("name");
      try (ResultSet rows = meta.getPrimaryKeys(null, null, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("schema", SCHEMA);
          key.put("table", name);
          key.put("column", rows.getString("COLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          primary.add(key);
        }
      }
      try (ResultSet rows = meta.getImportedKeys(null, null, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("schema", SCHEMA);
          key.put("table", name);
          key.put("column", rows.getString("FKCOLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          key.put("name", rows.getString("FK_NAME"));
          key.put("refSchema", SCHEMA);
          key.put("refTable", rows.getString("PKTABLE_NAME"));
          key.put("refColumn", rows.getString("PKCOLUMN_NAME"));
          foreign.add(key);
        }
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("tables", new ArrayList<Object>(tables.values()));
    result.put("primaryKeys", primary);
    result.put("foreignKeys", foreign);
    return result;
  }

  static boolean hasColumn(ResultSet rows, String name) throws SQLException {
    ResultSetMetaData meta = rows.getMetaData();
    for (int i = 1; i <= meta.getColumnCount(); i++) {
      if (name.equalsIgnoreCase(meta.getColumnLabel(i))) return true;
    }
    return false;
  }

  // The messages of the exception and its causes, once each (UCanAccess
  // wraps HSQLDB's and Jackcess's errors).
  static String describe(Throwable error) {
    StringBuilder text = new StringBuilder();
    Set<String> seen = new HashSet<>();
    for (Throwable e = error; e != null && seen.size() < 6; e = e.getCause()) {
      String message = e.getMessage();
      if (message == null || message.isBlank()) message = e.getClass().getSimpleName();
      boolean repeated = false;
      for (String line : seen) {
        if (line.contains(message)) repeated = true;
      }
      if (!repeated && seen.add(message)) {
        if (text.length() > 0) text.append('\n');
        text.append(message);
      }
      if (e.getCause() == e) break;
    }
    return text.toString();
  }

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
