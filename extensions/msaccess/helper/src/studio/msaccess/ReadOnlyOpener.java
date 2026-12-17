// Part of the Java half of the Microsoft Access extension of Rosetta DBT
// Studio (Apache-2.0, like UCanAccess and Jackcess it runs with).
//
// UCanAccess opens the Access file through a "Jackcess opener". Its own
// opener opens the file for writing; this one opens it read-only, so with
// "Open read-only" ticked the file is never opened for writing at all (a
// file on a read-only share or with read-only permissions opens too).
// AccessHelper names it with UCanAccess's `jackcessOpener` property.
//
// An encrypted file (a database password on .accdb, or RC4 / Office
// encryption on .mdb) is opened with Jackcess Encrypt and the password,
// as UCanAccess's own opener does.
package studio.msaccess;

import io.github.spannm.jackcess.Database;
import io.github.spannm.jackcess.DatabaseBuilder;
import io.github.spannm.jackcess.DateTimeType;
import io.github.spannm.jackcess.encrypt.CryptCodecProvider;
import java.io.File;
import java.io.IOException;
import java.nio.charset.Charset;
import net.ucanaccess.jdbc.IJackcessOpenerInterface;

public final class ReadOnlyOpener implements IJackcessOpenerInterface {
  @Override
  public Database open(File file, String password) throws IOException {
    return open(file, password, null);
  }

  @Override
  public Database open(File file, String password, Charset charset) throws IOException {
    DatabaseBuilder builder = new DatabaseBuilder().withFile(file).withReadOnly(true).withAutoSync(false);
    if (charset != null) builder.withCharset(charset);
    // The codec provider reads unencrypted files as they are, so it is
    // always set; the password is only used by an encrypted file.
    builder.withCodecProvider(new CryptCodecProvider(password == null || password.isEmpty() ? null : password));
    Database database = builder.open();
    // The same date handling as UCanAccess's own opener.
    database.setDateTimeType(DateTimeType.LOCAL_DATE_TIME);
    return database;
  }
}
