// The Java half of the DolphinDB extension of Rosetta DBT Studio (Apache-2.0,
// like the DolphinDB Java API it runs with).
//
// DolphinDB answers scripts and SQL over its own binary API protocol (port
// 8848). The official clients that decode every DolphinDB data form and type
// are the vendor's API libraries; this program uses the Java one
// (dolphindb-javaapi), so main.js runs it with the user's Java for each
// request:
//
//   java -cp dolphindb-helper.jar:dolphindb-javaapi.jar:slf4j-api.jar:slf4j-nop.jar
//        studio.dolphindb.DolphinDBHelper
//
// It reads JSON lines on stdin and writes one JSON line on stdout:
//   first line:  {"action": "test" | "query" | "schema",
//                 "conn": {"host", "port", "user", "password", "queryTimeout"},
//                 "script": "...", "maxRows": 10000}
//   later lines: {"action": "cancel"}  stops: see stop() below.
//   answer:      {"ok": true, ...} or {"ok": false, "error": "..."}
// When stdin closes before the answer (Studio went away), the job is
// cancelled and the program ends. It needs Java 11 or later.
package studio.dolphindb;

import com.xxdb.DBConnection;
import com.xxdb.data.BasicBoolean;
import com.xxdb.data.BasicDictionary;
import com.xxdb.data.BasicSet;
import com.xxdb.data.BasicTable;
import com.xxdb.data.Entity;
import com.xxdb.data.EntityBlockReader;
import com.xxdb.data.Matrix;
import com.xxdb.data.Scalar;
import com.xxdb.data.Vector;
import com.xxdb.io.ProgressListener;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class DolphinDBHelper {
  static final long MAX_SAFE_INTEGER = 9007199254740991L;
  static final int MAX_TEXT_CHARS = 1 << 20;
  static final int CONNECT_TIMEOUT_MS = 10000;
  // Rows per block when the server sends a table: the helper reads blocks
  // until it has maxRows, and drops the rest with the connection.
  static final int FETCH_SIZE = 8192;
  // DolphinDB's defaults for a job: priority 4 of 0..8, parallelism 64.
  static final int PRIORITY = 4;
  static final int PARALLELISM = 64;

  // The Data tree in one round trip: every DFS database the user can see,
  // its tables and their columns (schema(loadTable(...)).colDefs), and the
  // shared in-memory tables (objs(true)). A database or table that cannot be
  // read (no permission) becomes a row of kind "error" instead of failing
  // the whole tree.
  static final String TREE_SCRIPT = String.join("\n",
      "def studioTree() {",
      "  out = table(1:0, `kind`db`tbl`col`typ`pos`note`part, [STRING, STRING, STRING, STRING, STRING, INT, STRING, STRING]);",
      "  for (p in getClusterDFSDatabases()) {",
      "    names = array(STRING, 0);",
      "    try { names = getTables(database(p)); } catch (ex) { tableInsert(out, \"error\", p, \"\", \"\", \"\", 0, string(ex), \"\"); }",
      "    if (size(names) == 0) tableInsert(out, \"db\", p, \"\", \"\", \"\", 0, \"\", \"\");",
      "    for (t in names) {",
      "      try {",
      "        s = schema(loadTable(p, t));",
      "        c = s.colDefs;",
      "        n = size(c);",
      "        parts = \"\";",
      "        if (s.keys().find(\"partitionColumnName\") >= 0) parts = concat(string(flatten([s.partitionColumnName])), \",\");",
      "        tableInsert(out, take(\"dfs\", n), take(p, n), take(t, n), c.name, c.typeString, 0..(n - 1), string(c.comment), take(parts, n));",
      "      } catch (ex) { tableInsert(out, \"error\", p, t, \"\", \"\", 0, string(ex), \"\"); }",
      "    }",
      "  }",
      "  for (t in exec name from objs(true) where shared = true and form = \"TABLE\") {",
      "    try {",
      "      c = schema(objByName(t, true)).colDefs;",
      "      n = size(c);",
      "      tableInsert(out, take(\"shared\", n), take(\"\", n), take(t, n), c.name, c.typeString, 0..(n - 1), take(\"\", n), take(\"\", n));",
      "    } catch (ex) { tableInsert(out, \"error\", \"\", t, \"\", \"\", 0, string(ex), \"\"); }",
      "  }",
      "  return out;",
      "}",
      "studioTree();");

  private static final Object LOCK = new Object();
  private static volatile DBConnection connection;
  private static volatile Map<String, Object> settings = Map.of();
  private static volatile boolean cancelled;
  // Seconds of the query timeout that ended the job; 0 while none did.
  private static volatile int timedOut;
  private static volatile boolean answered;

  private DolphinDBHelper() {}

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
      } catch (OutOfMemoryError error) {
        result = error("The result is too large for the helper's memory: return fewer rows (or use limit / top).");
      } catch (Throwable error) {
        String message = error.getMessage();
        result = error(cancelled ? stoppedMessage() : message == null ? String.valueOf(error) : message);
      }
      answer(out, result);
      System.exit(0);
    }, "dolphindb-request");
    work.setDaemon(true);
    work.start();
    // A query timeout: the job is cancelled on the server when it is up.
    Object conn = request.get("conn");
    @SuppressWarnings("unchecked")
    int timeout = conn instanceof Map ? Math.max(number(((Map<String, Object>) conn).get("queryTimeout"), 0), 0) : 0;
    if (timeout > 0 && "query".equals(request.get("action"))) {
      Thread timer = new Thread(() -> {
        try {
          Thread.sleep(timeout * 1000L);
        } catch (InterruptedException ignored) {
          return;
        }
        timedOut = timeout;
        cancelJob();
        answer(out, error(stoppedMessage()));
        System.exit(0);
      }, "dolphindb-timeout");
      timer.setDaemon(true);
      timer.start();
    }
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

  // Stop: a second connection with the same login cancels this session's
  // running job (cancelConsoleJob on the rootJobId that getConsoleJobs()
  // lists for this session), then the answer "Query cancelled" and the end
  // of the program, which closes the first connection. DolphinDB stops a
  // cancelled job at its next check (between tasks of a query, between steps
  // of a loop); a sleep or a single call into a plugin runs to its end.
  static void stop(PrintWriter out) {
    cancelJob();
    answer(out, error("Query cancelled"));
    System.exit(0);
  }

  static void cancelJob() {
    cancelled = true;
    DBConnection running = connection;
    if (running == null) return;
    String session = running.getSessionID();
    if (session == null || !session.matches("-?\\d+")) return;
    Thread canceller = new Thread(() -> {
      DBConnection other = new DBConnection();
      try {
        if (open(other, settings)) {
          other.run("jobs = exec rootJobId from getConsoleJobs() where sessionId = " + session + "l;"
              + " if (size(jobs) > 0) cancelConsoleJob(jobs);");
        }
      } catch (Throwable ignored) {
        // The job ended meanwhile, or the server is gone.
      } finally {
        other.close();
      }
    }, "dolphindb-cancel");
    canceller.setDaemon(true);
    canceller.start();
    try {
      canceller.join(5000);
    } catch (InterruptedException ignored) {
      // Ending anyway.
    }
  }

  static String stoppedMessage() {
    return timedOut > 0
        ? "Query timeout: the job ran longer than " + timedOut + " s and was cancelled on the server"
        : "Query cancelled";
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

  @SuppressWarnings("unchecked")
  static Map<String, Object> handle(Map<String, Object> request) throws Exception {
    String action = String.valueOf(request.get("action"));
    settings = (Map<String, Object>) request.getOrDefault("conn", Map.of());
    DBConnection opened = new DBConnection();
    if (!open(opened, settings)) {
      return error(unreachable(settings));
    }
    connection = opened;
    switch (action) {
      case "test":
        return test();
      case "query":
        return query(String.valueOf(request.getOrDefault("script", "")), number(request.get("maxRows"), 10000));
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

  // Connects and signs in. False when there is no DolphinDB on the port (the
  // Java API logs the reason instead of throwing); a wrong login throws with
  // the server's message.
  static boolean open(DBConnection target, Map<String, Object> conn) throws Exception {
    String host = text(conn, "host", "localhost");
    int port = Integer.parseInt(text(conn, "port", "8848"));
    if (!target.connect(host, port, CONNECT_TIMEOUT_MS, 0, false)) return false;
    String user = text(conn, "user", "");
    if (!user.isEmpty()) {
      Object password = conn.get("password");
      target.login(user, password == null ? "" : String.valueOf(password), false);
    }
    return true;
  }

  // Why the connection failed, from a plain socket to the same place.
  static String unreachable(Map<String, Object> conn) {
    String host = text(conn, "host", "localhost");
    String port = text(conn, "port", "8848");
    String reason;
    try (Socket socket = new Socket()) {
      socket.connect(new InetSocketAddress(host, Integer.parseInt(port)), CONNECT_TIMEOUT_MS);
      reason = "the port answers, but not as a DolphinDB server";
    } catch (Exception error) {
      reason = error.getClass().getSimpleName() + (error.getMessage() != null ? ": " + error.getMessage() : "");
    }
    return "Could not connect to DolphinDB at " + host + ":" + port + " (" + reason + ")";
  }

  static Map<String, Object> test() throws Exception {
    Map<String, Object> result = new LinkedHashMap<>();
    Entity version = connection.run("version()");
    result.put("ok", true);
    result.put("server", version.getString());
    result.put("java", System.getProperty("java.version"));
    return result;
  }

  // Runs the script (DolphinDB runs all of it and answers with the value of
  // its last statement) and turns that value into rows.
  static Map<String, Object> query(String script, int maxRows) throws Exception {
    Entity value = connection.run(script, (ProgressListener) null, PRIORITY, PARALLELISM, FETCH_SIZE);
    if (cancelled) throw new IllegalStateException(stoppedMessage());
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    if (value instanceof EntityBlockReader) {
      readBlocks((EntityBlockReader) value, maxRows, result);
    } else {
      toRows(value, maxRows, result);
    }
    return result;
  }

  // A value sent in blocks: a table in blocks of rows, or a tuple (an ANY
  // vector) one item per block. Blocks are read until maxRows rows are in.
  static void readBlocks(EntityBlockReader reader, int maxRows, Map<String, Object> result) throws Exception {
    List<Object> fields = null;
    List<Object> rows = new ArrayList<>();
    boolean truncated = false;
    boolean tuple = false;
    while (reader.hasNext()) {
      Entity block = reader.read();
      if (fields == null) {
        tuple = !(block instanceof BasicTable);
        fields = tuple ? new ArrayList<>(List.of(field("value", Entity.DATA_TYPE.DT_ANY))) : tableFields((BasicTable) block);
      }
      if (tuple) {
        if (rows.size() >= maxRows) {
          truncated = true;
          break;
        }
        rows.add(single(entityValue(block)));
      } else {
        truncated = addTableRows((BasicTable) block, maxRows, rows);
        if (truncated) break;
      }
    }
    result.put("fields", fields == null ? List.of() : fields);
    result.put("rows", rows);
    result.put("rowCount", rows.size());
    result.put("truncated", truncated);
    result.put("form", tuple ? "VECTOR" : "TABLE");
  }

  static List<Object> tableFields(BasicTable table) {
    List<Object> fields = new ArrayList<>();
    for (int c = 0; c < table.columns(); c++) {
      fields.add(field(table.getColumnName(c), table.getColumn(c).getDataType()));
    }
    return fields;
  }

  // Adds the table's rows until maxRows; true when rows were left out.
  static boolean addTableRows(BasicTable table, int maxRows, List<Object> rows) {
    int count = table.columns();
    for (int r = 0; r < table.rows(); r++) {
      if (rows.size() >= maxRows) return true;
      List<Object> row = new ArrayList<>(count);
      for (int c = 0; c < count; c++) row.add(cell(table.getColumn(c), r));
      rows.add(row);
    }
    return false;
  }

  static Map<String, Object> field(String name, Entity.DATA_TYPE type) {
    Map<String, Object> field = new LinkedHashMap<>();
    field.put("name", name);
    field.put("type", typeName(type));
    return field;
  }

  // DT_TIMESTAMP is TIMESTAMP, DT_INT_ARRAY is INT[] (DolphinDB's names).
  static String typeName(Entity.DATA_TYPE type) {
    if (type == null) return "";
    String name = type.name().replaceFirst("^DT_", "");
    return name.endsWith("_ARRAY") ? name.substring(0, name.length() - 6) + "[]" : name;
  }

  // Any other value as rows: a scalar is one cell, a vector, pair or set one
  // column, a matrix its columns (with row labels first when it has them), a
  // dictionary key and value; nothing (an assignment) no rows.
  static void toRows(Entity value, int maxRows, Map<String, Object> result) {
    List<Object> fields = new ArrayList<>();
    List<Object> rows = new ArrayList<>();
    boolean truncated = false;
    Entity.DATA_FORM form = value == null ? Entity.DATA_FORM.DF_SCALAR : value.getDataForm();
    if (value == null || value.getDataType() == Entity.DATA_TYPE.DT_VOID && form == Entity.DATA_FORM.DF_SCALAR) {
      result.put("fields", fields);
      result.put("rows", rows);
      result.put("rowCount", 0);
      result.put("form", "VOID");
      return;
    }
    if (value instanceof BasicTable) {
      fields = tableFields((BasicTable) value);
      truncated = addTableRows((BasicTable) value, maxRows, rows);
    } else if (value instanceof Scalar) {
      fields.add(field("value", value.getDataType()));
      rows.add(single(scalarValue((Scalar) value)));
    } else if (value instanceof Vector) {
      Vector vector = (Vector) value;
      fields.add(field("value", vector.getDataType()));
      for (int i = 0; i < vector.rows(); i++) {
        if (rows.size() >= maxRows) {
          truncated = true;
          break;
        }
        rows.add(single(cell(vector, i)));
      }
    } else if (value instanceof BasicSet) {
      Vector keys = ((BasicSet) value).keys();
      fields.add(field("value", value.getDataType()));
      for (int i = 0; i < keys.rows(); i++) {
        if (rows.size() >= maxRows) {
          truncated = true;
          break;
        }
        rows.add(single(cell(keys, i)));
      }
    } else if (value instanceof Matrix) {
      Matrix matrix = (Matrix) value;
      boolean rowLabels = matrix.hasRowLabel();
      if (rowLabels) fields.add(field("", matrix.getRowLabels().getDataType()));
      for (int c = 0; c < matrix.columns(); c++) {
        String name = matrix.hasColumnLabel() ? matrix.getColumnLabel(c).getString() : "#" + c;
        fields.add(field(name, value.getDataType()));
      }
      for (int r = 0; r < matrix.rows(); r++) {
        if (rows.size() >= maxRows) {
          truncated = true;
          break;
        }
        List<Object> row = new ArrayList<>();
        if (rowLabels) row.add(cell(matrix.getRowLabels(), r));
        for (int c = 0; c < matrix.columns(); c++) {
          row.add(matrix.isNull(r, c) ? null : scalarValue(matrix.get(r, c)));
        }
        rows.add(row);
      }
    } else if (value instanceof BasicDictionary) {
      BasicDictionary dictionary = (BasicDictionary) value;
      fields.add(field("key", dictionary.getKeyDataType()));
      fields.add(field("value", dictionary.getDataType()));
      for (Map.Entry<Entity, Entity> entry : dictionary.entrySet()) {
        if (rows.size() >= maxRows) {
          truncated = true;
          break;
        }
        List<Object> row = new ArrayList<>();
        row.add(entityValue(entry.getKey()));
        row.add(entityValue(entry.getValue()));
        rows.add(row);
      }
    } else {
      fields.add(field("value", value.getDataType()));
      rows.add(single(clip(value.getString())));
    }
    result.put("fields", fields);
    result.put("rows", rows);
    result.put("rowCount", rows.size());
    result.put("truncated", truncated);
    result.put("form", form.name().replaceFirst("^DF_", ""));
  }

  static List<Object> single(Object value) {
    List<Object> row = new ArrayList<>(1);
    row.add(value);
    return row;
  }

  // One cell of a column: null for DolphinDB's null, a scalar as JSON can
  // carry it, a nested value (an array vector's row, a tuple's item) as
  // DolphinDB's text.
  static Object cell(Vector vector, int i) {
    if (vector.isNull(i)) return null;
    return entityValue(vector.get(i));
  }

  static Object entityValue(Entity entity) {
    if (entity == null) return null;
    if (entity instanceof Scalar) return scalarValue((Scalar) entity);
    return clip(entity.getString());
  }

  static Object scalarValue(Scalar scalar) {
    if (scalar == null || scalar.isNull()) return null;
    Entity.DATA_TYPE type = scalar.getDataType();
    try {
      switch (type) {
        case DT_VOID:
          return null;
        case DT_BOOL:
          return ((BasicBoolean) scalar).getBoolean();
        case DT_BYTE:
        case DT_SHORT:
        case DT_INT:
          return scalar.getNumber().intValue();
        case DT_LONG: {
          long v = scalar.getNumber().longValue();
          return Math.abs(v) <= MAX_SAFE_INTEGER ? (Object) v : Long.toString(v);
        }
        case DT_FLOAT:
        case DT_DOUBLE:
          return scalar.getNumber().doubleValue();
        default:
          break;
      }
    } catch (Exception error) {
      return scalar.getString();
    }
    String text = scalar.getString();
    if (scalar.getDataCategory() == Entity.DATA_CATEGORY.TEMPORAL) return isoTemporal(type, text);
    return clip(text);
  }

  // DolphinDB writes 2026.01.02, 2026.01M, 09:30m, 2026.01.02T09:30:00.123
  // and 2026.01.02T09 (DATEHOUR); Studio gets 2026-01-02, 2026-01, 09:30,
  // 2026-01-02 09:30:00.123 and 2026-01-02 09:00, with every digit kept and
  // no time zone applied.
  static String isoTemporal(Entity.DATA_TYPE type, String text) {
    if (text == null) return null;
    String out = text.replaceFirst("^(-?\\d{4})\\.(\\d{2})\\.(\\d{2})", "$1-$2-$3");
    switch (type) {
      case DT_MONTH:
        return out.replaceFirst("^(-?\\d{4})\\.(\\d{2})M$", "$1-$2");
      case DT_MINUTE:
        return out.replaceFirst("m$", "");
      case DT_DATEHOUR:
        return out.replace('T', ' ') + ":00";
      case DT_DATEMINUTE:
        return out.replace('T', ' ').replaceFirst("m$", "");
      default:
        return out.replace('T', ' ');
    }
  }

  static String clip(String text) {
    if (text == null || text.length() <= MAX_TEXT_CHARS) return text;
    return text.substring(0, MAX_TEXT_CHARS) + "... (" + text.length() + " characters)";
  }

  // The Data tree rows (see TREE_SCRIPT).
  static Map<String, Object> schema() throws Exception {
    Entity value = connection.run(TREE_SCRIPT);
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("ok", true);
    List<Object> rows = new ArrayList<>();
    if (value instanceof BasicTable) {
      BasicTable table = (BasicTable) value;
      String[] names = {"kind", "db", "tbl", "col", "typ", "pos", "note", "part"};
      for (int r = 0; r < table.rows(); r++) {
        Map<String, Object> row = new LinkedHashMap<>();
        for (String name : names) row.put(name, cell(table.getColumn(name), r));
        rows.add(row);
      }
    }
    result.put("columns", rows);
    return result;
  }

  // A small JSON reader and writer: the helper has no other dependencies.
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
