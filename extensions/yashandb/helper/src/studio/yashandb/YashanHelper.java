// The Java half of the YashanDB extension of Rosetta DBT Studio
// (Apache-2.0).
//
// YashanDB servers speak YashanDB's own binary protocol, with no client for
// Node, so main.js runs this small program with the user's Java and the
// YashanDB JDBC driver (vendor/yashandb-jdbc-1.10.19.jar, Apache-2.0,
// bundled; or a newer jar the user points to) for each request:
//
//   java -cp yashandb-helper.jar:<yashandb-jdbc.jar> studio.yashandb.YashanHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema" | "schemas",
//                 "conn": {"host", "port", "database", "user", "password",
//                          "schema", "properties", "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
package studio.yashandb;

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
import java.sql.DriverManager;
import java.sql.PreparedStatement;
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

public final class YashanHelper {
  static final String DRIVER_CLASS = "com.yashandb.jdbc.Driver";
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;
  // The schemas of YashanDB itself: its catalog (SYS), spatial data
  // (MDSYS), the audit and security administrators' (AUDITOR, SECURITOR)
  // and distributed transactions (XA_SYS), and PUBLIC, which holds the
  // public synonyms (over 800 of them, for the dictionary views). They are
  // not shown in the Data tree or the picker.
  static final Set<String> SYSTEM_SCHEMAS = new HashSet<>(List.of(
      "SYS", "MDSYS", "AUDITOR", "SECURITOR", "XA_SYS", "PUBLIC"));

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile boolean cancelled;
  private static volatile boolean answered;
  private static int queryTimeout;
  private static PrintWriter out;

  private YashanHelper() {}

  public static void main(String[] args) throws Exception {
    // The driver logs every SQL error to stderr through java.util.logging;
    // the errors reach Studio in the answer instead.
    java.util.logging.LogManager.getLogManager().reset();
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
    }, "yashandb-request");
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

  // Stop. Statement.cancel() asks the YashanDB server to end the statement;
  // the server ends it at once (tested with YashanDB 23.4.7.100 and driver
  // 1.10.19: "YAS-02094 current session has been killed or canceled"). It is sent in its own thread so that it cannot hold Stop
  // up; the helper answers "Query cancelled" at once and ends, which also
  // closes the connection, so the server rolls back and frees the session.
  static void stop(PrintWriter out, String message) {
    cancelled = true;
    Statement statement = running;
    Thread canceller = null;
    if (statement != null) {
      canceller = new Thread(() -> {
        try {
          statement.cancel();
        } catch (Throwable ignored) {
          // Already finished.
        }
      }, "yashandb-cancel");
      canceller.setDaemon(true);
      canceller.start();
    }
    answer(out, error(message));
    try {
      if (canceller != null) canceller.join(1500);
      else Thread.sleep(100);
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
    if ("schemas".equals(action)) {
      // The picker lists schemas before one is chosen: sign in without one.
      Map<String, Object> plain = new LinkedHashMap<>(conn);
      plain.remove("schema");
      connection = open(plain);
      return schemas();
    }
    connection = open(conn);
    switch (action) {
      case "test":
        return test();
      case "query":
        return query((List<Object>) request.getOrDefault("statements", List.of()), number(request.get("maxRows"), 10000));
      case "schema":
        return schema(text(conn, "schema", ""), Boolean.TRUE.equals(conn.get("onlySchema")));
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

  // jdbc:yasdb://host:port/database; the user, password and the connection
  // properties go to the driver as properties, so no value needs escaping.
  // The server takes any database name (one instance is one database); the
  // driver wants one in the URL.
  static String url(Map<String, Object> conn) {
    String host = text(conn, "host", "localhost");
    if (host.contains(":") && !host.startsWith("[")) host = "[" + host + "]";
    return "jdbc:yasdb://" + host + ":" + text(conn, "port", "1688") + "/" + text(conn, "database", "yashandb");
  }

  static Properties properties(Map<String, Object> conn) {
    Properties properties = new Properties();
    for (String part : text(conn, "properties", "").split(";")) {
      int equals = part.indexOf('=');
      if (equals > 0) properties.setProperty(part.substring(0, equals).trim(), part.substring(equals + 1).trim());
    }
    String user = text(conn, "user", "");
    if (!user.isEmpty()) properties.setProperty("user", user);
    Object password = conn.get("password");
    if (password != null && !String.valueOf(password).isEmpty()) properties.setProperty("password", String.valueOf(password));
    return properties;
  }

  static Connection open(Map<String, Object> conn) throws SQLException {
    Driver driver;
    try {
      driver = (Driver) Class.forName(DRIVER_CLASS).getDeclaredConstructor().newInstance();
    } catch (ClassNotFoundException error) {
      throw new SQLException("The YashanDB JDBC driver (" + DRIVER_CLASS + ") is not in the jar set as \"JDBC driver jar\"");
    } catch (ReflectiveOperationException error) {
      throw new SQLException("The YashanDB JDBC driver could not be loaded: " + error);
    }
    DriverManager.setLoginTimeout(30);
    Connection opened = driver.connect(url(conn), properties(conn));
    if (opened == null) throw new SQLException("The driver did not accept the URL " + url(conn));
    connection = opened;
    opened.setAutoCommit(true);
    useSchema(opened, text(conn, "schema", ""));
    return opened;
  }

  // Unqualified names mean the connection's schema: ALTER SESSION SET
  // CURRENT_SCHEMA, which YashanDB allows only with the ALTER SESSION
  // privilege, so it is skipped when the schema is the user's own.
  static void useSchema(Connection opened, String schema) throws SQLException {
    if (schema.isEmpty()) return;
    try (Statement statement = opened.createStatement();
        ResultSet rows = statement.executeQuery("SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') FROM DUAL")) {
      if (rows.next() && schema.equals(rows.getString(1))) return;
    }
    try (Statement statement = opened.createStatement()) {
      statement.execute("ALTER SESSION SET CURRENT_SCHEMA = \"" + schema.replace("\"", "") + "\"");
    } catch (SQLException error) {
      throw new SQLException("Could not use schema " + schema + ": " + describe(error), error.getSQLState(), error.getErrorCode());
    }
  }

  static Map<String, Object> test() throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    DatabaseMetaData meta = connection.getMetaData();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery(
            "SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA'), (SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1) FROM DUAL")) {
      result.put("ok", rows.next());
      result.put("schema", rows.getString(1));
      result.put("version", rows.getString(2) == null ? "" : rows.getString(2).trim());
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

  // The query timeout: after the given seconds the statement is ended the
  // way Stop ends it (cancelled on the server, the connection closed).
  // Statement.setQueryTimeout is not used: the answer should come at once,
  // not when the server gets to the cancel.
  static Thread watchdog(PrintWriter out, int seconds) {
    Thread timer = new Thread(() -> {
      try {
        Thread.sleep(seconds * 1000L);
      } catch (InterruptedException finished) {
        return;
      }
      stop(out, "Query timeout: the statement ran longer than " + seconds
          + " s, so it was cancelled on the server and the connection was closed");
    }, "yashandb-timeout");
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
    int[] precisions = new int[count];
    for (int i = 1; i <= count; i++) {
      Map<String, Object> field = new LinkedHashMap<>();
      String label = meta.getColumnLabel(i);
      field.put("name", label == null || label.isEmpty() ? "(expression)" : label);
      field.put("type", meta.getColumnType(i));
      field.put("typeName", meta.getColumnTypeName(i));
      fields.add(field);
      types[i - 1] = meta.getColumnType(i);
      typeNames[i - 1] = String.valueOf(meta.getColumnTypeName(i)).toUpperCase();
      try {
        scales[i - 1] = meta.getScale(i);
      } catch (SQLException ignored) {
        scales[i - 1] = -1;
      }
      try {
        precisions[i - 1] = meta.getPrecision(i);
      } catch (SQLException ignored) {
        precisions[i - 1] = 0;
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
      for (int i = 1; i <= count; i++) row.add(value(rows, i, types[i - 1], typeNames[i - 1], scales[i - 1], precisions[i - 1]));
      data.add(row);
    }
    result.put("fields", fields);
    result.put("rows", data);
    result.put("rowCount", data.size());
    result.put("truncated", truncated);
  }

  // A value as JSON can carry it without losing anything.
  static Object value(ResultSet rows, int i, int type, String typeName, int scale, int precision) throws SQLException {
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
        if (v == null) return null;
        // A whole-number NUMBER that fits JavaScript's safe range is a
        // number; any other stays exact text.
        if (v.signum() == 0 && scale <= 0) return 0L;
        if (scale <= 0 && v.scale() <= 0 && v.abs().compareTo(BigDecimal.valueOf(MAX_SAFE_INTEGER)) <= 0) return v.longValueExact();
        return v.toPlainString();
      }
      case Types.REAL:
      case Types.FLOAT:
      case Types.DOUBLE: {
        double v = rows.getDouble(i);
        return rows.wasNull() ? null : v;
      }
      case Types.BIT:
        // BIT(n) with n > 1 is a string of bits: shown as its bits, 1010.
        if (precision > 1) return rows.getString(i);
        // fall through: BIT(1) is true or false
      case Types.BOOLEAN: {
        boolean v = rows.getBoolean(i);
        return rows.wasNull() ? null : v;
      }
      case Types.DATE: {
        // An Oracle-style DATE: the day and a time of day to the second.
        java.sql.Timestamp v = rows.getTimestamp(i);
        return v == null ? null : timestamp(v);
      }
      case Types.TIMESTAMP: {
        java.sql.Timestamp v = rows.getTimestamp(i);
        return v == null ? null : timestamp(v);
      }
      case Types.BINARY:
      case Types.VARBINARY:
      case Types.LONGVARBINARY:
      case Types.BLOB: {
        byte[] v = type == Types.BLOB ? blob(rows, i) : rows.getBytes(i);
        return v == null ? null : hex(v);
      }
      case Types.CLOB:
      case Types.NCLOB:
      case Types.LONGVARCHAR: {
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

  // 2026-12-01 08:00:00, with the fraction only when there is one
  // (2026-12-01 08:00:00.25); the wall-clock time as stored, never shifted.
  static String timestamp(java.sql.Timestamp v) {
    String text = v.toLocalDateTime().toString().replace('T', ' ');
    if (text.length() == 16) text += ":00";
    if (text.indexOf('.') > 0) text = text.replaceAll("0+$", "");
    return text;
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

  // "'SYS','SYSSSO',..." for an IN list (fixed names, no user text).
  static String systemList() {
    StringBuilder list = new StringBuilder();
    for (String name : SYSTEM_SCHEMAS) {
      if (list.length() > 0) list.append(',');
      list.append('\'').append(name).append('\'');
    }
    return list.toString();
  }

  // The Data tree: the tables, views and synonyms of every schema but YashanDB's
  // own (or of the connection's schema only), from the Oracle-style
  // dictionary views (ALL_OBJECTS, ALL_TAB_COLUMNS, ALL_CONSTRAINTS,
  // ALL_CONS_COLUMNS), which show what the signed-in user may see.
  static Map<String, Object> schema(String only, boolean onlySchema) throws SQLException {
    boolean one = onlySchema && !only.isEmpty();
    String where = one ? "OWNER = ?" : "OWNER NOT IN (" + systemList() + ")";
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    String objects = "SELECT OWNER, OBJECT_NAME, OBJECT_TYPE FROM ALL_OBJECTS WHERE " + where
        + " AND OBJECT_TYPE IN ('TABLE', 'VIEW', 'SYNONYM', 'MATERIALIZED VIEW') AND OBJECT_NAME NOT LIKE '##%' ORDER BY 1, 2";
    try (PreparedStatement statement = prepare(objects, one ? only : null); ResultSet rows = statement.executeQuery()) {
      while (rows.next()) {
        String owner = rows.getString(1);
        String name = rows.getString(2);
        String kind = trimmed(rows.getString(3));
        Map<String, Object> table = new LinkedHashMap<>();
        table.put("schema", owner);
        table.put("name", name);
        table.put("type", kind.contains("VIEW") ? "VIEW" : "SYNONYM".equals(kind) ? "SYNONYM" : "TABLE");
        table.put("columns", new ArrayList<Object>());
        tables.put(owner + "." + name, table);
      }
    }
    // COLUMN_ID counts from 0 in YashanDB; IDENTITY_COLUMN is Y for an
    // identity column.
    String columns = "SELECT OWNER, TABLE_NAME, COLUMN_NAME, DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE, NULLABLE, COLUMN_ID + 1, DATA_DEFAULT, IDENTITY_COLUMN"
        + " FROM ALL_TAB_COLUMNS WHERE " + where + " ORDER BY 1, 2, 9";
    try (PreparedStatement statement = prepare(columns, one ? only : null); ResultSet rows = statement.executeQuery()) {
      while (rows.next()) {
        Map<String, Object> table = tables.get(rows.getString(1) + "." + rows.getString(2));
        if (table == null) continue;
        Map<String, Object> column = new LinkedHashMap<>();
        column.put("name", rows.getString(3));
        column.put("typeName", trimmed(rows.getString(4)));
        column.put("length", rows.getLong(5));
        long precision = rows.getLong(6);
        column.put("precision", rows.wasNull() ? null : precision);
        long scale = rows.getLong(7);
        column.put("scale", rows.wasNull() ? null : scale);
        column.put("nullable", !"N".equals(trimmed(rows.getString(8))));
        column.put("position", rows.getInt(9));
        column.put("default", trimmed(rows.getString(10)));
        column.put("autoincrement", "Y".equals(trimmed(rows.getString(11))));
        @SuppressWarnings("unchecked")
        List<Object> list = (List<Object>) table.get("columns");
        list.add(column);
      }
    }
    List<Object> primary = new ArrayList<>();
    // POSITION counts from 0 in YashanDB.
    String keys = "SELECT c.OWNER, c.TABLE_NAME, k.COLUMN_NAME, k.POSITION + 1 FROM ALL_CONSTRAINTS c"
        + " JOIN ALL_CONS_COLUMNS k ON k.OWNER = c.OWNER AND k.CONSTRAINT_NAME = c.CONSTRAINT_NAME AND k.TABLE_NAME = c.TABLE_NAME"
        + " WHERE c.CONSTRAINT_TYPE = 'P' AND c." + where + " ORDER BY 1, 2, 4";
    try (PreparedStatement statement = prepare(keys, one ? only : null); ResultSet rows = statement.executeQuery()) {
      while (rows.next()) {
        Map<String, Object> key = new LinkedHashMap<>();
        key.put("schema", rows.getString(1));
        key.put("table", rows.getString(2));
        key.put("column", rows.getString(3));
        key.put("seq", rows.getInt(4));
        primary.add(key);
      }
    }
    List<Object> foreign = new ArrayList<>();
    String references = "SELECT c.OWNER, c.TABLE_NAME, k.COLUMN_NAME, k.POSITION + 1, c.CONSTRAINT_NAME, r.OWNER, r.TABLE_NAME, rk.COLUMN_NAME"
        + " FROM ALL_CONSTRAINTS c"
        + " JOIN ALL_CONS_COLUMNS k ON k.OWNER = c.OWNER AND k.CONSTRAINT_NAME = c.CONSTRAINT_NAME AND k.TABLE_NAME = c.TABLE_NAME"
        + " JOIN ALL_CONSTRAINTS r ON r.OWNER = c.R_OWNER AND r.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME"
        + " JOIN ALL_CONS_COLUMNS rk ON rk.OWNER = r.OWNER AND rk.CONSTRAINT_NAME = r.CONSTRAINT_NAME AND rk.TABLE_NAME = r.TABLE_NAME AND rk.POSITION = k.POSITION"
        + " WHERE c.CONSTRAINT_TYPE = 'R' AND c." + where + " ORDER BY 1, 2, 5, 4";
    try (PreparedStatement statement = prepare(references, one ? only : null); ResultSet rows = statement.executeQuery()) {
      while (rows.next()) {
        Map<String, Object> key = new LinkedHashMap<>();
        key.put("schema", rows.getString(1));
        key.put("table", rows.getString(2));
        key.put("column", rows.getString(3));
        key.put("seq", rows.getInt(4));
        key.put("name", rows.getString(5));
        key.put("refSchema", rows.getString(6));
        key.put("refTable", rows.getString(7));
        key.put("refColumn", rows.getString(8));
        foreign.add(key);
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("tables", new ArrayList<Object>(tables.values()));
    result.put("primaryKeys", primary);
    result.put("foreignKeys", foreign);
    return result;
  }

  static PreparedStatement prepare(String sql, String only) throws SQLException {
    PreparedStatement statement = connection.prepareStatement(sql);
    if (only != null) statement.setString(1, only);
    return statement;
  }

  // The schemas the user can see (in YashanDB a schema is a user), without
  // YashanDB's own.
  static Map<String, Object> schemas() throws SQLException {
    List<Object> names = new ArrayList<>();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery(
            "SELECT USERNAME FROM ALL_USERS ORDER BY 1")) {
      while (rows.next()) {
        String name = rows.getString(1);
        if (name != null && !SYSTEM_SCHEMAS.contains(name)) names.add(name);
      }
    }
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("schemas", names);
    return result;
  }

  // The message of each exception in the chain, once, without the driver's
  // "[line: 0 column: 0]" when it says nothing: "[line: 1 column: 15]
  // YAS-02012 table or view does not exist". The YAS-nnnnn code is in it.
  static String describe(SQLException error) {
    StringBuilder text = new StringBuilder();
    Set<String> seen = new HashSet<>();
    for (Throwable e = error; e != null; e = next(e)) {
      String line = String.valueOf(e.getMessage()).trim().replaceFirst("^\\[line: 0 column: 0\\]\\s*", "");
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
