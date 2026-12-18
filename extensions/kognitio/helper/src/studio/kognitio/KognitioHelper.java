// The Java half of the Kognitio extension of Rosetta DBT Studio (MIT, like the
// extension).
//
// Kognitio's server speaks its own network protocol, which only Kognitio's
// own client libraries speak (the JDBC driver, or the native ODBC driver), so
// main.js runs this small program with the user's Java for each request, with
// the Kognitio JDBC driver jar the user has (KognitioJDBC.jar, from Kognitio's
// client tools or a Kognitio installation):
//
//   java -cp kognitio-helper.jar:KognitioJDBC.jar studio.kognitio.KognitioHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema" | "schemas",
//                 "conn": {"host", "port", "user", "password", "schema",
//                          "encryption", "trustStore", "trustStorePassword",
//                          "queryTimeout"},
//                 "statements": ["..."], "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the statement is
// cancelled and the program ends. It needs Java 11 or later.
package studio.kognitio;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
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
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;

public final class KognitioHelper {
  // Schemas Kognitio keeps for itself (the catalog in SYS, ODBC's views).
  static final Set<String> SYSTEM_SCHEMAS = new HashSet<>(List.of("SYS", "ODBC"));
  static final String DRIVER_CLASS = "com.kognitio.jdbc.Driver";
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_BINARY_BYTES = 4096;
  static final int MAX_TEXT_CHARS = 1 << 20;

  private static final Object LOCK = new Object();
  private static volatile Statement running;
  private static volatile Connection connection;
  private static volatile boolean cancelled;
  private static volatile boolean timedOut;
  private static volatile boolean answered;
  // A trust store this run wrote from a PEM certificate; deleted at the end.
  private static volatile File madeTrustStore;
  // Seconds; 0 is none. Kognitio's driver does not act on
  // Statement.setQueryTimeout, so a timer cancels the statement instead.
  private static int queryTimeout;

  private KognitioHelper() {}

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
        result = error(failure(describe(error)));
      } catch (Throwable error) {
        result = error(failure(String.valueOf(error)));
      } finally {
        closeQuietly();
        forgetTrustStore();
      }
      answer(out, result);
      System.exit(0);
    }, "kognitio-request");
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

  // What a failed statement is reported as: Stop and the query timeout end
  // a statement with RS2003 "Query aborted", which says less than this.
  static String failure(String message) {
    if (timedOut) {
      return "Query timeout: the statement ran longer than " + queryTimeout
          + " seconds and was cancelled on the server (" + message + ")";
    }
    return cancelled ? "Query cancelled" : message;
  }

  // Stop: Statement.cancel, which Kognitio's driver sends to the server (the
  // statement ends with RS2003 "Query aborted"), then the answer "Query
  // cancelled" and the end of the program, which closes the session.
  static void stop(PrintWriter out) {
    cancel();
    answer(out, error("Query cancelled"));
    try {
      Thread.sleep(300);
    } catch (InterruptedException ignored) {
      // Ending anyway.
    }
    forgetTrustStore();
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
    cancelRunning();
    // Closing may wait for the running statement, so it gets its own thread.
    Thread closer = new Thread(KognitioHelper::closeQuietly, "kognitio-close");
    closer.setDaemon(true);
    closer.start();
  }

  static void cancelRunning() {
    Statement statement = running;
    if (statement != null) {
      try {
        statement.cancel();
      } catch (Throwable ignored) {
        // Already finished (the driver then has no session to cancel on).
      }
    }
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

  static void forgetTrustStore() {
    File made = madeTrustStore;
    madeTrustStore = null;
    if (made != null) made.delete();
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> handle(Map<String, Object> request) throws Exception {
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

  static boolean isSystem(String schema) {
    return schema == null || SYSTEM_SCHEMAS.contains(schema.toUpperCase(Locale.ROOT));
  }

  static int number(Object value, int fallback) {
    return value instanceof Number ? ((Number) value).intValue() : fallback;
  }

  static String text(Map<String, Object> conn, String key, String fallback) {
    Object value = conn.get(key);
    String result = value == null ? "" : String.valueOf(value).trim();
    return result.isEmpty() ? fallback : result;
  }

  static String url(Map<String, Object> conn) {
    return "jdbc:kognitio://" + text(conn, "host", "localhost") + ":" + text(conn, "port", "6550");
  }

  // The driver's connection properties. Since Kognitio 8.2.4 the driver
  // asks for an encrypted session and checks the server's certificate
  // against a trust store: Java's own, or the one given. Encryption "off"
  // sends requestencryption=false (a plain session).
  static Properties properties(Map<String, Object> conn) throws Exception {
    Properties properties = new Properties();
    String user = text(conn, "user", "");
    if (!user.isEmpty()) properties.setProperty("user", user);
    Object password = conn.get("password");
    if (password != null && !String.valueOf(password).isEmpty()) properties.setProperty("password", String.valueOf(password));
    if ("off".equals(text(conn, "encryption", "on"))) {
      properties.setProperty("requestencryption", "false");
      return properties;
    }
    String trustStore = text(conn, "trustStore", "");
    if (trustStore.isEmpty()) return properties;
    File file = new File(trustStore);
    if (!file.isFile()) throw new SQLException("The trust store or certificate " + trustStore + " does not exist", "08001");
    if (isPem(file)) {
      // A PEM certificate (such as the server's servercert-<system id>.pem):
      // written into a trust store of this run only, with a random password.
      String madePassword = randomPassword();
      madeTrustStore = trustStoreFromPem(file, madePassword);
      properties.setProperty("truststorepath", madeTrustStore.getAbsolutePath());
      properties.setProperty("truststorepassword", madePassword);
    } else {
      String storePassword = text(conn, "trustStorePassword", "");
      if (storePassword.isEmpty()) {
        throw new SQLException("The trust store " + trustStore + " needs its password (Trust store password), or give the server's PEM certificate instead", "08001");
      }
      properties.setProperty("truststorepath", file.getAbsolutePath());
      properties.setProperty("truststorepassword", storePassword);
    }
    return properties;
  }

  static boolean isPem(File file) throws Exception {
    byte[] head = new byte[64];
    int read;
    try (InputStream stream = new FileInputStream(file)) {
      read = stream.read(head);
    }
    return read > 0 && new String(head, 0, read, StandardCharsets.US_ASCII).contains("-----BEGIN");
  }

  static String randomPassword() {
    SecureRandom random = new SecureRandom();
    StringBuilder text = new StringBuilder();
    for (int i = 0; i < 24; i++) text.append((char) ('a' + random.nextInt(26)));
    return text.toString();
  }

  static File trustStoreFromPem(File pem, String password) throws Exception {
    Collection<? extends Certificate> certificates;
    try (InputStream stream = new FileInputStream(pem)) {
      certificates = CertificateFactory.getInstance("X.509").generateCertificates(stream);
    }
    if (certificates.isEmpty()) throw new SQLException("No certificate is in " + pem, "08001");
    KeyStore store = KeyStore.getInstance("JKS");
    store.load(null, null);
    int i = 0;
    for (Certificate certificate : certificates) store.setCertificateEntry("kognitio-" + (i++), certificate);
    File file = Files.createTempFile("kognitio-trust-", ".jks").toFile();
    file.deleteOnExit();
    try (OutputStream stream = new FileOutputStream(file)) {
      store.store(stream, password.toCharArray());
    }
    return file;
  }

  static Connection open(Map<String, Object> conn) throws Exception {
    Driver driver;
    try {
      driver = (Driver) Class.forName(DRIVER_CLASS).getDeclaredConstructor().newInstance();
    } catch (ClassNotFoundException error) {
      throw new SQLException("The Kognitio JDBC driver (" + DRIVER_CLASS + ") is not in the JDBC driver jar given");
    }
    Connection opened = driver.connect(url(conn), properties(conn));
    if (opened == null) throw new SQLException("The Kognitio JDBC driver did not accept " + url(conn));
    String schema = text(conn, "schema", "");
    if (!schema.isEmpty()) {
      try (Statement statement = opened.createStatement()) {
        statement.execute("SET SCHEMA " + schemaName(schema));
      } catch (SQLException error) {
        opened.close();
        throw new SQLException("Could not set the schema " + schema + ": " + describe(error), error.getSQLState(), error);
      }
    }
    return opened;
  }

  // A plain name is written as it is, so Kognitio folds it to upper case
  // like any unquoted name (studio_demo is the schema STUDIO_DEMO); any
  // other name is quoted and kept exactly.
  static String schemaName(String schema) {
    if (schema.matches("[A-Za-z_][A-Za-z0-9_]*")) return schema;
    return "\"" + schema.replace("\"", "\"\"") + "\"";
  }

  static Map<String, Object> test() throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    DatabaseMetaData meta = connection.getMetaData();
    try (Statement statement = connection.createStatement();
        ResultSet rows = statement.executeQuery("SELECT 1")) {
      rows.next();
      result.put("ok", rows.getInt(1) == 1);
    }
    result.put("server", meta.getDatabaseProductName() + " " + meta.getDatabaseProductVersion());
    result.put("driver", meta.getDriverName() + " " + meta.getDriverVersion());
    result.put("java", System.getProperty("java.version"));
    return result;
  }

  // Runs the statements in order on one connection (auto-commit), and
  // answers with the last one's rows or update count. Kognitio runs a
  // query when its first row is fetched, so the statement counts as
  // running (for Stop and the timeout) until its rows are read.
  static Map<String, Object> query(List<Object> statements, int maxRows) throws SQLException {
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    result.put("fields", List.of());
    result.put("rows", List.of());
    result.put("rowCount", 0);
    Thread timer = null;
    if (queryTimeout > 0) {
      timer = new Thread(() -> {
        try {
          Thread.sleep(queryTimeout * 1000L);
        } catch (InterruptedException finished) {
          return;
        }
        timedOut = true;
        cancelRunning();
      }, "kognitio-timeout");
      timer.setDaemon(true);
      timer.start();
    }
    try {
      for (Object item : statements) {
        String sql = String.valueOf(item);
        if (cancelled || timedOut) throw new SQLException("Query aborted");
        try (Statement statement = connection.createStatement()) {
          statement.setMaxRows(maxRows + 1);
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
    } finally {
      if (timer != null) timer.interrupt();
    }
    if (cancelled || timedOut) throw new SQLException("Query aborted");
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
      case Types.CLOB:
      case Types.NCLOB: {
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

  // The Data tree: tables and views of the user schemas, their columns,
  // primary keys and foreign keys, from JDBC metadata (Kognitio's driver
  // answers it from the SYS.IPE_ catalog tables).
  static Map<String, Object> schema() throws SQLException {
    DatabaseMetaData meta = connection.getMetaData();
    Map<String, Map<String, Object>> tables = new LinkedHashMap<>();
    try (ResultSet rows = meta.getTables(null, null, "%", new String[] {"TABLE", "VIEW"})) {
      while (rows.next()) {
        String schema = rows.getString("TABLE_SCHEM");
        if (isSystem(schema)) continue;
        Map<String, Object> table = new LinkedHashMap<>();
        table.put("schema", schema);
        table.put("name", rows.getString("TABLE_NAME"));
        table.put("type", rows.getString("TABLE_TYPE"));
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
          key.put("column", rows.getString("COLUMN_NAME"));
          key.put("seq", rows.getInt("KEY_SEQ"));
          primary.add(key);
        }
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
        if (!isSystem(schema)) names.add(schema);
      }
    }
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
      String line = e.getMessage() + (e.getSQLState() != null && !e.getMessage().contains(e.getSQLState()) ? " (SQLState " + e.getSQLState() + ")" : "");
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
