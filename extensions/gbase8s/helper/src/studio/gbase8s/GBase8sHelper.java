// The Java half of the GBase 8s extension of Rosetta DBT Studio
// (Apache-2.0).
//
// GBase 8s (a database that grew out of IBM Informix) speaks SQLI, a binary
// protocol with no client for Node, so main.js runs this small program with
// the user's Java and the GBase 8s JDBC driver jar the user downloaded (the
// extension does not carry it: see vendor/LICENSES.md) for each request:
//
//   java -cp gbase8s-helper.jar:<jdbc-x.y.z.jar> studio.gbase8s.GBase8sHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema" | "databases",
//                 "conn": {"host", "port", "database", "server", "user",
//                          "password", "properties", "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
package studio.gbase8s;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Clob;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.Driver;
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

public final class GBase8sHelper {
  static final String DRIVER_CLASS = "com.gbasedbt.jdbc.Driver";
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;
  // The first table id of a user table when the database has no " VERSION"
  // row (Informix's own layout): lower ids are the system catalog. GBase 8s
  // 8.8 adds catalog views of its own (user_tables, dba_objects, dual, ...)
  // at ids 570 and up and keeps its " VERSION" row at 999, so there user
  // tables start at 1000: see firstUserTabid().
  static final int FIRST_USER_TABID = 100;

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile boolean cancelled;
  private static volatile boolean answered;
  private static int queryTimeout;
  private static PrintWriter out;

  private GBase8sHelper() {}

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
    }, "gbase8s-request");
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

  // Stop. The GBase 8s driver accepts Statement.cancel() but the server
  // may go on with the statement (as Informix does), so it is still sent, in its own thread so that it cannot hold Stop up, and
  // then the helper answers "Query cancelled" and ends at once. Ending
  // closes the connection, and the server ends a session whose client has
  // gone at once, with its running statement (rolled back): onstat -g sql
  // shows it gone within a second.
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
      }, "gbase8s-cancel");
      canceller.setDaemon(true);
      canceller.start();
    }
    answer(out, error(message));
    try {
      Thread.sleep(200);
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
    if ("databases".equals(action)) {
      // The databases of the server, read from sysmaster, which every
      // server has.
      Map<String, Object> master = new LinkedHashMap<>(conn);
      master.put("database", "sysmaster");
      connection = open(master);
      return databases();
    }
    connection = open(conn);
    switch (action) {
      case "test":
        return test();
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

  // jdbc:gbasedbt-sqli://host:port/database[:GBASEDBTSERVER=name;KEY=value;...]
  static String url(Map<String, Object> conn) {
    StringBuilder url = new StringBuilder("jdbc:gbasedbt-sqli://")
        .append(text(conn, "host", "localhost")).append(':').append(text(conn, "port", "9088"))
        .append('/').append(text(conn, "database", "sysmaster"));
    List<String> settings = new ArrayList<>();
    String server = text(conn, "server", "");
    if (!server.isEmpty()) settings.add("GBASEDBTSERVER=" + server);
    for (String part : text(conn, "properties", "").split(";")) {
      if (!part.trim().isEmpty()) settings.add(part.trim());
    }
    if (!settings.isEmpty()) url.append(':').append(String.join(";", settings));
    return url.toString();
  }

  static Connection open(Map<String, Object> conn) throws SQLException {
    Driver driver;
    try {
      driver = (Driver) Class.forName(DRIVER_CLASS).getDeclaredConstructor().newInstance();
    } catch (ClassNotFoundException error) {
      throw new SQLException("The GBase 8s JDBC driver (" + DRIVER_CLASS + ") is not in the jar set as \"JDBC driver jar\"");
    } catch (ReflectiveOperationException error) {
      throw new SQLException("The GBase 8s JDBC driver could not be loaded: " + error);
    }
    Properties properties = new Properties();
    String user = text(conn, "user", "");
    if (!user.isEmpty()) properties.setProperty("user", user);
    Object password = conn.get("password");
    if (password != null && !String.valueOf(password).isEmpty()) properties.setProperty("password", String.valueOf(password));
    // Seconds to wait for the server when signing in.
    properties.setProperty("LOGINTIMEOUT", "30000");
    Connection opened = driver.connect(url(conn), properties);
    if (opened == null) throw new SQLException("The driver did not accept the URL " + url(conn));
    return opened;
  }

  static Map<String, Object> test() throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    DatabaseMetaData meta = connection.getMetaData();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT DBINFO('version', 'full') FROM systables WHERE tabid = 1")) {
      result.put("ok", rows.next());
      result.put("version", rows.getString(1) == null ? "" : rows.getString(1).trim());
    }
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

  // The query timeout: the driver does not end a running statement by
  // itself (setQueryTimeout and cancel() leave it running on the server),
  // so a timer ends it the way Stop does: the helper answers and ends, and
  // the server ends the session with the statement.
  static Thread watchdog(PrintWriter out, int seconds) {
    Thread timer = new Thread(() -> {
      try {
        Thread.sleep(seconds * 1000L);
      } catch (InterruptedException finished) {
        return;
      }
      stop(out, "Query timeout: the statement ran longer than " + seconds
          + " s, so the connection was closed and the server ended it");
    }, "gbase8s-timeout");
    timer.setDaemon(true);
    timer.start();
    return timer;
  }

  static void readRows(ResultSet rows, int maxRows, Map<String, Object> result) throws SQLException {
    ResultSetMetaData meta = rows.getMetaData();
    int count = meta.getColumnCount();
    List<Object> fields = new ArrayList<>();
    int[] types = new int[count];
    String[] typeNames = new String[count];
    int[] scales = new int[count];
    for (int i = 1; i <= count; i++) {
      Map<String, Object> field = new LinkedHashMap<>();
      String label = meta.getColumnLabel(i);
      field.put("name", label == null || label.isEmpty() ? "(expression)" : label);
      field.put("type", meta.getColumnType(i));
      field.put("typeName", meta.getColumnTypeName(i));
      fields.add(field);
      types[i - 1] = meta.getColumnType(i);
      typeNames[i - 1] = String.valueOf(meta.getColumnTypeName(i)).toLowerCase();
      try {
        scales[i - 1] = meta.getScale(i);
      } catch (SQLException ignored) {
        scales[i - 1] = -1;
      }
    }
    List<Object> data = new ArrayList<>();
    boolean truncated = false;
    while (rows.next()) {
      if (data.size() >= maxRows) {
        truncated = true;
        break;
      }
      List<Object> row = new ArrayList<>(count);
      for (int i = 1; i <= count; i++) row.add(value(rows, i, types[i - 1], typeNames[i - 1], scales[i - 1]));
      data.add(row);
    }
    result.put("fields", fields);
    result.put("rows", data);
    result.put("rowCount", data.size());
    result.put("truncated", truncated);
  }

  // A value as JSON can carry it without losing anything.
  static Object value(ResultSet rows, int i, int type, String typeName, int scale) throws SQLException {
    // The driver reports INTERVAL with a numeric type code: it is text.
    if (typeName.startsWith("interval")) return rows.getString(i);
    switch (type) {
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
        if (v == null) return null;
        // A whole-number DECIMAL (COUNT(*) is DECIMAL in GBase 8s) that fits
        // JavaScript's safe range is a number; any other stays exact text.
        if (scale == 0 && v.signum() == 0) return 0L;
        if (scale == 0 && v.scale() <= 0 && v.abs().compareTo(BigDecimal.valueOf(MAX_SAFE_INTEGER)) <= 0) return v.longValueExact();
        return v.toPlainString();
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
        Clob v = rows.getClob(i);
        if (v == null) return null;
        long length = v.length();
        String head = v.getSubString(1, (int) Math.min(length, MAX_TEXT_CHARS));
        return length > MAX_TEXT_CHARS ? head + "... (" + length + " characters)" : head;
      }
      default: {
        String v = rows.getString(i);
        if (v != null && v.length() > MAX_TEXT_CHARS) return v.substring(0, MAX_TEXT_CHARS) + "... (" + v.length() + " characters)";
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

  static String trimmed(String value) {
    return value == null ? null : value.trim();
  }

  // The first table id of a user table: the one after the catalog's
  // " VERSION" row (999 on GBase 8s 8.8, 99 on Informix), else 100.
  static int firstUserTabid() throws SQLException {
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT MAX(tabid) FROM systables WHERE tabname = ' VERSION'")) {
      if (rows.next()) {
        int version = rows.getInt(1);
        if (!rows.wasNull() && version + 1 > FIRST_USER_TABID) return version + 1;
      }
    }
    return FIRST_USER_TABID;
  }

  // The Data tree of the connection's database: its user tables, views and
  // synonyms (systables after the catalog, see firstUserTabid()) grouped by
  // owner, their columns from JDBC metadata, primary keys and foreign keys.
  static Map<String, Object> schema() throws SQLException {
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    String sql = "SELECT TRIM(owner), TRIM(tabname), tabtype FROM systables WHERE tabid >= " + firstUserTabid()
        + " AND tabtype IN ('T', 'V', 'S', 'P', 'E') ORDER BY 1, 2";
    try (Statement statement = connection.createStatement(); ResultSet rows = statement.executeQuery(sql)) {
      while (rows.next()) {
        String owner = rows.getString(1);
        String name = rows.getString(2);
        String kind = trimmed(rows.getString(3));
        Map<String, Object> table = new LinkedHashMap<>();
        table.put("schema", owner);
        table.put("name", name);
        table.put("type", "V".equals(kind) ? "VIEW" : "S".equals(kind) || "P".equals(kind) ? "SYNONYM" : "TABLE");
        table.put("columns", new ArrayList<Object>());
        tables.put(owner + "." + name, table);
      }
    }
    DatabaseMetaData meta = connection.getMetaData();
    try (ResultSet rows = meta.getColumns(null, null, "%", "%")) {
      while (rows.next()) {
        Map<String, Object> table = tables.get(trimmed(rows.getString("TABLE_SCHEM")) + "." + trimmed(rows.getString("TABLE_NAME")));
        if (table == null) continue;
        Map<String, Object> column = new LinkedHashMap<>();
        column.put("name", trimmed(rows.getString("COLUMN_NAME")));
        column.put("typeName", trimmed(rows.getString("TYPE_NAME")));
        column.put("dataType", rows.getInt("DATA_TYPE"));
        column.put("size", rows.getInt("COLUMN_SIZE"));
        int digits = rows.getInt("DECIMAL_DIGITS");
        column.put("digits", rows.wasNull() ? null : digits);
        column.put("position", rows.getInt("ORDINAL_POSITION"));
        column.put("nullable", "YES".equals(trimmed(rows.getString("IS_NULLABLE"))));
        String auto = null;
        try {
          auto = rows.getString("IS_AUTOINCREMENT");
        } catch (SQLException ignored) {
          // Older drivers have no such column.
        }
        String typeName = String.valueOf(rows.getString("TYPE_NAME")).toLowerCase();
        column.put("autoincrement", "YES".equals(trimmed(auto)) || typeName.contains("serial"));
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
      String schema = (String) table.get("schema");
      String name = (String) table.get("name");
      try (ResultSet rows = meta.getPrimaryKeys(null, schema, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("schema", schema);
          key.put("table", name);
          key.put("column", trimmed(rows.getString("COLUMN_NAME")));
          key.put("seq", rows.getInt("KEY_SEQ"));
          primary.add(key);
        }
      }
      try (ResultSet rows = meta.getImportedKeys(null, schema, name)) {
        while (rows.next()) {
          Map<String, Object> key = new LinkedHashMap<>();
          key.put("schema", schema);
          key.put("table", name);
          key.put("column", trimmed(rows.getString("FKCOLUMN_NAME")));
          key.put("seq", rows.getInt("KEY_SEQ"));
          key.put("name", trimmed(rows.getString("FK_NAME")));
          key.put("refSchema", trimmed(rows.getString("PKTABLE_SCHEM")));
          key.put("refTable", trimmed(rows.getString("PKTABLE_NAME")));
          key.put("refColumn", trimmed(rows.getString("PKCOLUMN_NAME")));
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

  // The server's databases, without its own (sysmaster, sysutils, sysuser,
  // sysadmin, sys, sysha, syscdr...).
  static Map<String, Object> databases() throws SQLException {
    List<Object> names = new ArrayList<>();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT TRIM(name) FROM sysdatabases ORDER BY 1")) {
      while (rows.next()) {
        String name = rows.getString(1);
        if (!isSystemDatabase(name)) names.add(name);
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("databases", names);
    return result;
  }

  static final Set<String> SYSTEM_DATABASES = new HashSet<>(List.of(
      "sysmaster", "sysutils", "sysuser", "sysadmin", "sys", "sysha", "syscdr", "syscdcv1", "sys_ha"));

  static boolean isSystemDatabase(String name) {
    return name == null || SYSTEM_DATABASES.contains(name.toLowerCase());
  }

  // The message, GBase error code and SQLState of each exception in the
  // chain, once: "Database (x) not found... [GBase error -329]".
  static String describe(SQLException error) {
    StringBuilder text = new StringBuilder();
    Set<String> seen = new HashSet<>();
    for (Throwable e = error; e != null; e = next(e)) {
      String line = String.valueOf(e.getMessage()).trim();
      if (e instanceof SQLException) {
        SQLException sql = (SQLException) e;
        if (sql.getErrorCode() != 0) line += " [GBase error " + sql.getErrorCode() + "]";
        if (sql.getSQLState() != null) line += " (SQLState " + sql.getSQLState() + ")";
      }
      if (seen.add(line)) {
        if (text.length() > 0) text.append('\n');
        text.append(line);
      }
      if (seen.size() > 5) break;
    }
    return text.toString();
  }

  static Throwable next(Throwable e) {
    if (e instanceof SQLException && ((SQLException) e).getNextException() != null) return ((SQLException) e).getNextException();
    return e.getCause() == e ? null : e.getCause();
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
