// The Java half of the HyperSQL (HSQLDB) extension of Rosetta DBT Studio
// (MIT, like the extension).
//
// A HyperSQL server (org.hsqldb.server.Server, or WebServer for HTTP) speaks
// HyperSQL's own binary protocol, over TCP (hsql://, hsqls:// with TLS) or
// tunnelled in HTTP (http://, https://). Only HyperSQL's JDBC driver
// (hsqldb.jar) speaks it, so main.js runs this small program with the
// user's Java for each request:
//
//   java -cp hsqldb-helper.jar:hsqldb-2.7.4.jar studio.hsqldb.HsqldbHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema" | "schemas",
//                 "conn": {"protocol", "host", "port", "database", "user",
//                          "password", "schema", "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
//
// The URL is always a server URL (jdbc:hsqldb:hsql://, hsqls://, http://
// or https://): the helper never opens a database file or an in-memory
// database itself.
package studio.hsqldb;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Clob;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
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

public final class HsqldbHelper {
  // Schemas HyperSQL keeps for itself.
  static final Set<String> SYSTEM_SCHEMAS = new HashSet<>(List.of("INFORMATION_SCHEMA", "SYSTEM_LOBS"));
  static final Set<String> PROTOCOLS = new HashSet<>(List.of("hsql", "hsqls", "http", "https"));
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;

  // The Data tree, from the SQL standard INFORMATION_SCHEMA views (which
  // show only what the signed-in user may see).
  static final String NOT_SYSTEM = " NOT IN ('INFORMATION_SCHEMA', 'SYSTEM_LOBS')";
  static final String TABLES_SQL =
      "SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM INFORMATION_SCHEMA.TABLES"
          + " WHERE TABLE_SCHEMA" + NOT_SYSTEM + " ORDER BY TABLE_SCHEMA, TABLE_NAME";
  static final String COLUMNS_SQL =
      "SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, DATA_TYPE, DTD_IDENTIFIER,"
          + " CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, IS_NULLABLE, IS_IDENTITY, IS_GENERATED,"
          + " COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA" + NOT_SYSTEM
          + " ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION";
  static final String PRIMARY_KEYS_SQL =
      "SELECT k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME, k.ORDINAL_POSITION"
          + " FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS t JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k"
          + " ON k.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = t.CONSTRAINT_NAME"
          + " WHERE t.CONSTRAINT_TYPE = 'PRIMARY KEY' AND k.TABLE_SCHEMA" + NOT_SYSTEM;
  static final String FOREIGN_KEYS_SQL =
      "SELECT k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME, k.ORDINAL_POSITION, k.CONSTRAINT_NAME,"
          + " u.TABLE_SCHEMA AS REF_SCHEMA, u.TABLE_NAME AS REF_TABLE, u.COLUMN_NAME AS REF_COLUMN"
          + " FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r"
          + " JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k"
          + " ON k.CONSTRAINT_SCHEMA = r.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = r.CONSTRAINT_NAME"
          + " JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE u"
          + " ON u.CONSTRAINT_SCHEMA = r.UNIQUE_CONSTRAINT_SCHEMA AND u.CONSTRAINT_NAME = r.UNIQUE_CONSTRAINT_NAME"
          + " AND u.ORDINAL_POSITION = k.POSITION_IN_UNIQUE_CONSTRAINT"
          + " WHERE k.TABLE_SCHEMA" + NOT_SYSTEM;
  static final String SCHEMAS_SQL =
      "SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME" + NOT_SYSTEM + " ORDER BY SCHEMA_NAME";

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile boolean cancelled;
  private static volatile boolean answered;
  // Seconds; 0 is none. HyperSQL ends a statement that runs longer.
  private static int queryTimeout;

  private HsqldbHelper() {}

  public static void main(String[] args) throws Exception {
    BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
    PrintWriter out = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8), false);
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
    }, "hsqldb-request");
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

  // Stop: Statement.cancel, which HyperSQL's driver sends to the server
  // (over TCP and over HTTP); the server ends the statement at its next
  // check ("statement execution aborted", SQLState 40502). Then the answer
  // "Query cancelled" and the end of the program, which closes the
  // connection; the server rolls back the session's uncommitted work.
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
    Thread closer = new Thread(HsqldbHelper::closeQuietly, "hsqldb-close");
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

  // jdbc:hsqldb:<protocol>://host:port/alias; no alias is the server's
  // default database. Anything else (a file: or mem: URL, ;properties) is
  // refused, so the driver never opens a database inside this program.
  static String url(Map<String, Object> conn) throws SQLException {
    String protocol = text(conn, "protocol", "hsql").toLowerCase();
    if (!PROTOCOLS.contains(protocol)) throw new SQLException("Unknown protocol " + protocol + " (hsql, hsqls, http or https)");
    String host = text(conn, "host", "localhost");
    String alias = text(conn, "database", "");
    if (alias.matches(".*[;/:\\\\\\s].*") || host.matches(".*[;/\\\\\\s].*")) {
      throw new SQLException("The host and the database alias are names only: no URL, path or ;properties");
    }
    String defaultPort = protocol.equals("hsql") ? "9001" : protocol.equals("hsqls") ? "554" : protocol.equals("http") ? "80" : "443";
    // An IPv6 address goes in brackets.
    String hostPart = host.contains(":") && !host.startsWith("[") ? "[" + host + "]" : host;
    return "jdbc:hsqldb:" + protocol + "://" + hostPart + ":" + text(conn, "port", defaultPort) + (alias.isEmpty() ? "" : "/" + alias);
  }

  static Connection open(Map<String, Object> conn) throws SQLException {
    try {
      Class.forName("org.hsqldb.jdbc.JDBCDriver");
    } catch (ClassNotFoundException error) {
      throw new SQLException("hsqldb-2.7.4.jar is missing next to the helper");
    }
    Properties properties = new Properties();
    properties.setProperty("user", text(conn, "user", "SA"));
    Object password = conn.get("password");
    properties.setProperty("password", password == null ? "" : String.valueOf(password));
    DriverManager.setLoginTimeout(30);
    Connection opened = DriverManager.getConnection(url(conn), properties);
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
        ResultSet rows = statement.executeQuery("VALUES (1)")) {
      rows.next();
      result.put("ok", rows.getInt(1) == 1);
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
    String[] typeNames = new String[count];
    for (int i = 1; i <= count; i++) {
      Map<String, Object> field = new LinkedHashMap<>();
      field.put("name", meta.getColumnLabel(i));
      field.put("type", meta.getColumnType(i));
      field.put("typeName", meta.getColumnTypeName(i));
      fields.add(field);
      types[i - 1] = meta.getColumnType(i);
      typeNames[i - 1] = String.valueOf(meta.getColumnTypeName(i));
    }
    List<Object> data = new ArrayList<>();
    boolean truncated = false;
    while (rows.next()) {
      if (data.size() >= maxRows) {
        truncated = true;
        break;
      }
      List<Object> row = new ArrayList<>(count);
      for (int i = 1; i <= count; i++) row.add(value(rows, i, types[i - 1], typeNames[i - 1]));
      data.add(row);
    }
    result.put("fields", fields);
    result.put("rows", data);
    result.put("rowCount", data.size());
    result.put("truncated", truncated);
  }

  // A value as JSON can carry it without losing anything.
  static Object value(ResultSet rows, int i, int type, String typeName) throws SQLException {
    // UUID is BINARY(16) to JDBC; its text is the usual 8-4-4-4-12 form.
    if ("UUID".equalsIgnoreCase(typeName)) return rows.getString(i);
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
      case Types.BOOLEAN: {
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
        // BIT strings, dates, times, intervals and arrays as HyperSQL's text.
        return rows.getString(i);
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

  // Runs one catalog query; each row as a map of its column labels.
  static List<Map<String, Object>> rowsOf(String sql) throws SQLException {
    List<Map<String, Object>> list = new ArrayList<>();
    try (PreparedStatement statement = connection.prepareStatement(sql); ResultSet rows = statement.executeQuery()) {
      ResultSetMetaData meta = rows.getMetaData();
      while (rows.next()) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (int i = 1; i <= meta.getColumnCount(); i++) {
          Object value = rows.getObject(i);
          row.put(meta.getColumnLabel(i), value instanceof Long ? (Object) ((Long) value).intValue() : value);
        }
        list.add(row);
      }
    }
    return list;
  }

  // The Data tree: tables and views of the user schemas, their columns,
  // primary keys and foreign keys, from INFORMATION_SCHEMA.
  static Map<String, Object> schema() throws SQLException {
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    for (Map<String, Object> row : rowsOf(TABLES_SQL)) {
      Map<String, Object> table = new LinkedHashMap<>();
      table.put("schema", row.get("TABLE_SCHEMA"));
      table.put("name", row.get("TABLE_NAME"));
      table.put("type", row.get("TABLE_TYPE"));
      table.put("columns", new ArrayList<Object>());
      tables.put(row.get("TABLE_SCHEMA") + "." + row.get("TABLE_NAME"), table);
    }
    for (Map<String, Object> row : rowsOf(COLUMNS_SQL)) {
      Map<String, Object> table = tables.get(row.get("TABLE_SCHEMA") + "." + row.get("TABLE_NAME"));
      if (table == null) continue;
      Map<String, Object> column = new LinkedHashMap<>();
      column.put("name", row.get("COLUMN_NAME"));
      column.put("typeName", row.get("DTD_IDENTIFIER"));
      column.put("dataType", row.get("DATA_TYPE"));
      Object length = row.get("CHARACTER_MAXIMUM_LENGTH");
      column.put("size", length != null ? length : row.get("NUMERIC_PRECISION"));
      column.put("precision", row.get("NUMERIC_PRECISION"));
      column.put("digits", row.get("NUMERIC_SCALE"));
      column.put("position", row.get("ORDINAL_POSITION"));
      column.put("nullable", "YES".equals(row.get("IS_NULLABLE")));
      column.put("autoincrement", "YES".equals(row.get("IS_IDENTITY")));
      column.put("generated", row.get("IS_GENERATED") != null && !"NEVER".equals(row.get("IS_GENERATED")));
      column.put("default", row.get("COLUMN_DEFAULT"));
      @SuppressWarnings("unchecked")
      List<Object> columns = (List<Object>) table.get("columns");
      columns.add(column);
    }
    List<Object> primary = new ArrayList<>();
    for (Map<String, Object> row : rowsOf(PRIMARY_KEYS_SQL)) {
      Map<String, Object> key = new LinkedHashMap<>();
      key.put("schema", row.get("TABLE_SCHEMA"));
      key.put("table", row.get("TABLE_NAME"));
      key.put("column", row.get("COLUMN_NAME"));
      key.put("seq", row.get("ORDINAL_POSITION"));
      primary.add(key);
    }
    List<Object> foreign = new ArrayList<>();
    for (Map<String, Object> row : rowsOf(FOREIGN_KEYS_SQL)) {
      Map<String, Object> key = new LinkedHashMap<>();
      key.put("schema", row.get("TABLE_SCHEMA"));
      key.put("table", row.get("TABLE_NAME"));
      key.put("column", row.get("COLUMN_NAME"));
      key.put("seq", row.get("ORDINAL_POSITION"));
      key.put("name", row.get("CONSTRAINT_NAME"));
      key.put("refSchema", row.get("REF_SCHEMA"));
      key.put("refTable", row.get("REF_TABLE"));
      key.put("refColumn", row.get("REF_COLUMN"));
      foreign.add(key);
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
    for (Map<String, Object> row : rowsOf(SCHEMAS_SQL)) names.add(row.get("SCHEMA_NAME"));
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("schemas", names);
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
