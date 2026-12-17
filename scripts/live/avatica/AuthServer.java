// Avatica server with HTTP BASIC or DIGEST sign-in, for the live tests.
// usage: AuthServer <jdbcUrl> <port> <JSON|PROTOBUF> <BASIC|DIGEST> <users.properties>
import org.apache.calcite.avatica.jdbc.JdbcMeta;
import org.apache.calcite.avatica.remote.Driver;
import org.apache.calcite.avatica.remote.LocalService;
import org.apache.calcite.avatica.server.HttpServer;

public class AuthServer {
  public static void main(String[] args) throws Exception {
    JdbcMeta meta = new JdbcMeta(args[0]);
    LocalService service = new LocalService(meta);
    HttpServer.Builder builder = new HttpServer.Builder()
        .withHandler(service, Driver.Serialization.valueOf(args[2]))
        .withPort(Integer.parseInt(args[1]));
    String[] roles = new String[] {"users"};
    if ("DIGEST".equals(args[3])) builder.withDigestAuthentication(args[4], roles);
    else builder.withBasicAuthentication(args[4], roles);
    HttpServer server = builder.build();
    server.start();
    System.out.println("Avatica " + args[3] + " " + args[2] + " on port " + server.getPort());
    server.join();
  }
}
