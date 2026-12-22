// UI half of the Cloud PostgreSQL extension: the tile, form and icon of a
// managed PostgreSQL connection (Amazon RDS / Aurora, Google Cloud SQL,
// Azure Database for PostgreSQL Flexible Server, or another server over
// TLS). A plain script in AMD shape, written without a build step so the
// extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.cloudpostgres',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'cloudpostgres',
      displayName: 'Cloud PostgreSQL',
      aliases: ['rds-postgres', 'aurora-postgres', 'cloudsql-postgres', 'azure-postgres'],
      capabilities: { dbt: true },
      secrets: [
        { field: 'username', key: 'user' },
        { field: 'password', key: 'password' },
        { field: 'token', key: 'token' },
        { field: 'keyfile', key: 'bigquery' },
        { field: 'awsSecretAccessKey', key: 'aws-secret', exportable: false },
        { field: 'awsSessionToken', key: 'aws-session', exportable: false },
      ],
      storedKeys: ['aws-secret', 'aws-session'],
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain mark: a cloud outline and "PG" on a rounded square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMmY1ZDhhIi8+PHBhdGggZD0iTTM0IDkwaDYyYTE4IDE4IDAgMCAwIDItMzUuOSAyNCAyNCAwIDAgMC00NS44LTcuNkEyMCAyMCAwIDAgMCAzNCA5MHoiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLW9wYWNpdHk9IjAuNDUiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjx0ZXh0IHg9IjY0IiB5PSI4MiIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMzQiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPlBHPC90ZXh0Pjwvc3ZnPgo=';

    // What picking a provider sets (the same values as PROVIDERS in main.js).
    const PROVIDERS = {
      aws: {
        label: 'Amazon RDS / Aurora PostgreSQL',
        short: 'AWS',
        sslmode: 'verify-full',
        caSource: 'aws-rds',
        auth: ['password', 'aws-iam'],
        hostHint: '<instance>.<id>.<region>.rds.amazonaws.com; Aurora: <cluster>.cluster-<id>.<region>.rds.amazonaws.com (writer) or .cluster-ro-... (reader)',
      },
      gcp: {
        label: 'Google Cloud SQL for PostgreSQL',
        short: 'Cloud SQL',
        sslmode: 'verify-ca',
        caSource: 'file',
        auth: ['password', 'gcp-iam'],
        hostHint: 'The instance\'s public or private IP, or 127.0.0.1 with the Cloud SQL Auth Proxy (then SSL mode disable: the proxy encrypts)',
      },
      azure: {
        label: 'Azure Database for PostgreSQL (Flexible Server)',
        short: 'Azure',
        sslmode: 'verify-full',
        caSource: 'system',
        auth: ['password', 'azure-entra'],
        hostHint: '<server>.postgres.database.azure.com',
      },
      other: {
        label: 'Other (any PostgreSQL over TLS)',
        short: 'PostgreSQL',
        sslmode: 'verify-full',
        caSource: 'system',
        auth: ['password', 'aws-iam', 'gcp-iam', 'azure-entra'],
        hostHint: 'The server name on its certificate',
      },
    };

    const AUTH_LABELS = {
      password: 'Password',
      'aws-iam': 'AWS IAM token (RDS IAM database authentication)',
      'gcp-iam': 'Google IAM token (gcloud auth print-access-token)',
      'azure-entra': 'Microsoft Entra token (az account get-access-token)',
    };

    const USER_HINTS = {
      password: 'The database user',
      'aws-iam': 'A database user with GRANT rds_iam; the IAM policy must allow rds-db:connect for it',
      'gcp-iam': 'The IAM principal added to the instance: an email, or a service account without .gserviceaccount.com',
      'azure-entra': 'The Entra user (user@tenant) or group name added as a role on the server. Not user@server: that was only for the retired Single Server',
    };

    const SSL_OPTIONS = [
      { value: 'verify-full', label: 'verify-full (certificate and host name checked)' },
      { value: 'verify-ca', label: 'verify-ca (certificate checked, not the host name)' },
      { value: 'require', label: 'require (encrypted, certificate not checked)' },
      { value: 'disable', label: 'disable (no TLS: Cloud SQL Auth Proxy, local server)' },
    ];

    const CA_OPTIONS = [
      { value: 'aws-rds', label: 'Amazon RDS CA bundle (included)' },
      { value: 'system', label: 'Public root certificates (Azure, Let\'s Encrypt, ...)' },
      { value: 'file', label: 'A CA file (Cloud SQL server-ca.pem, your own CA)' },
    ];

    // Fields that never go into the saved connection: Studio's keystore
    // holds them.
    const KEYSTORE_ONLY = ['awsSecretAccessKey', 'awsSessionToken'];

    const emptyConnection = (name) => ({
      type: 'cloudpostgres',
      provider: 'aws',
      host: '',
      port: 5432,
      database: 'postgres',
      schema: 'public',
      username: 'postgres',
      password: '',
      auth: 'password',
      sslmode: 'verify-full',
      caSource: 'aws-rds',
      sslrootcert: '',
      awsRegion: '',
      awsProfile: '',
      awsAccessKeyId: '',
      awsSecretAccessKey: '',
      awsSessionToken: '',
      gcloudPath: '',
      azPath: '',
      name: name || '',
    });

    // A new provider brings its TLS defaults, and a sign-in it offers.
    const withProvider = (form, provider) => {
      const spec = PROVIDERS[provider] || PROVIDERS.other;
      return {
        ...form,
        provider,
        sslmode: spec.sslmode,
        caSource: spec.caSource,
        auth: spec.auth.includes(form.auth) ? form.auth : 'password',
      };
    };

    // Puts the login where Studio reads it before a dbt or Rosetta command
    // runs (db-user-<name>, db-password-<name>, db-<field>-<name>), and the
    // AWS secret key and session token where the main half reads them. An
    // empty value is removed.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.auth === 'password' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = {
          dbname: conn.database,
          schema: conn.schema,
          'aws-secret': conn.auth === 'aws-iam' ? conn.awsSecretAccessKey : '',
          'aws-session': conn.auth === 'aws-iam' ? conn.awsSessionToken : '',
        };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // What is tested and sent to the main half: trimmed text, numbers as
    // numbers, defaults filled in. Keeps the AWS secret for this computer.
    const normalize = (form) => {
      const provider = PROVIDERS[form.provider] ? form.provider : 'other';
      const trim = (value) => String(value == null ? '' : value).trim();
      return {
        ...form,
        type: 'cloudpostgres',
        provider,
        host: trim(form.host),
        port: Number(form.port) || 5432,
        database: trim(form.database) || 'postgres',
        schema: trim(form.schema) || 'public',
        username: trim(form.username),
        auth: form.auth || 'password',
        password: form.auth && form.auth !== 'password' ? '' : form.password || '',
        sslmode: form.sslmode || PROVIDERS[provider].sslmode,
        caSource: form.caSource || PROVIDERS[provider].caSource,
        sslrootcert: trim(form.sslrootcert),
        awsRegion: trim(form.awsRegion),
        awsProfile: trim(form.awsProfile),
        awsAccessKeyId: trim(form.awsAccessKeyId),
        gcloudPath: trim(form.gcloudPath),
        azPath: trim(form.azPath),
      };
    };

    // What is saved: the same without the keystore-only secrets.
    const forStorage = (form) => {
      const conn = normalize(form);
      KEYSTORE_ONLY.forEach((field) => delete conn[field]);
      return conn;
    };

    // Set by activate: how the form asks the main half.
    let ipc = null;

    const CloudPostgresForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'cloudpostgres' ? saved : {}),
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [schemas, setSchemas] = React.useState([]);
      const [databases, setDatabases] = React.useState([]);
      const [busy, setBusy] = React.useState(null);
      const [isStoring, setIsStoring] = React.useState(false);
      const [notes, setNotes] = React.useState([]);
      const [check, setCheck] = React.useState(null);

      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      // An edited connection: the AWS secret is in the keystore, not in the
      // saved connection. Read it back so Test and the token button work.
      React.useEffect(() => {
        if (!connection || !secure || !secure.getConnectionField) return;
        const name = connection.connection.name;
        Promise.all([secure.getConnectionField('aws-secret', name), secure.getConnectionField('aws-session', name)])
          .then(([secret, session]) =>
            setForm((previous) => ({
              ...previous,
              awsSecretAccessKey: previous.awsSecretAccessKey || secret || '',
              awsSessionToken: previous.awsSessionToken || session || '',
            })),
          )
          .catch(() => {});
      }, []);

      // Notes on the host name: Aurora reader or writer endpoint, a host
      // name of another cloud, the retired user@server form.
      React.useEffect(() => {
        if (!ipc) return;
        let current = true;
        ipc
          .invoke('cloudpostgres:hints', { host: form.host, provider: form.provider, username: form.username })
          .then((answer) => {
            if (!current || !answer || !answer.ok) return;
            setNotes(answer.notes || []);
          })
          .catch(() => {});
        return () => {
          current = false;
        };
      }, [form.host, form.provider, form.username]);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'The server did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setCheck(null);
        setForm((previous) => (field === 'provider' ? withProvider(previous, value) : { ...previous, [field]: value }));
      };

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const full = normalize(form);
        setIsStoring(true);
        try {
          await storeLogin(secure, full);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        const toStore = forStorage(form);
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half; shows its error in the status line.
      const ask = async (what, channel, onAnswer) => {
        if (!ipc) return;
        setBusy(what);
        setStatus(null);
        try {
          const answer = await ipc.invoke(channel, normalize(form));
          if (!answer || !answer.ok) setStatus({ severity: 'error', text: `${(answer && answer.error) || 'no answer'}` });
          else await onAnswer(answer);
        } catch (error) {
          setStatus({ severity: 'error', text: `${(error && error.message) || error}` });
        } finally {
          setBusy(null);
        }
      };

      const listSchemas = () => ask('schemas', 'cloudpostgres:list-schemas', (answer) => setSchemas(answer.items));
      const listDatabases = () => ask('databases', 'cloudpostgres:list-databases', (answer) => setDatabases(answer.items));
      const checkServer = () => ask('check', 'cloudpostgres:check', (answer) => setCheck(answer.result));
      // A fresh token in the keystore as db-token-<name>, which Studio sets
      // as an environment variable for dbt (profiles.yml reads it as pass).
      const tokenForDbt = () =>
        ask('token', 'cloudpostgres:token', async (answer) => {
          if (!secure || !secure.setDatabaseToken) {
            setStatus({ severity: 'error', text: 'This Studio build has no keystore for the token.' });
            return;
          }
          await secure.setDatabaseToken(answer.token, normalize(form).name);
          setStatus({
            severity: 'success',
            text: `A token for dbt is stored. It works for about ${answer.minutes} minutes: get a new one before a dbt run after that.`,
          });
        });

      const field = (name, label, extra = {}) =>
        h(Mui.TextField, {
          key: name,
          label,
          value: form[name] == null ? '' : form[name],
          onChange: set(name),
          size: 'small',
          ...extra,
        });

      const select = (name, label, options, helperText) =>
        h(
          Mui.TextField,
          { key: name, select: true, label, value: form[name] || options[0].value, onChange: set(name), size: 'small', helperText },
          ...options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
        );

      // A text field with a picker button: the list replaces the text field
      // once it has items.
      const picker = (name, label, items, onList, what, helperText) => {
        const current = form[name];
        const choices = items.includes(current) || !current ? items : [current, ...items];
        return h(
          Mui.Box,
          { key: `${name}-row`, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
          choices.length
            ? h(
                Mui.TextField,
                { key: name, select: true, label, value: current || '', onChange: set(name), size: 'small', sx: { flex: 1 }, helperText },
                ...choices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
              )
            : h(Mui.TextField, { key: name, label, value: current || '', onChange: set(name), size: 'small', sx: { flex: 1 }, helperText }),
          h(
            Mui.Button,
            {
              key: `list-${name}`,
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: onList,
              disabled: !ipc || Boolean(busy) || !ready,
              sx: { mt: 0.5 },
            },
            busy === what ? 'Listing...' : `List ${what}`,
          ),
        );
      };

      const provider = PROVIDERS[form.provider] ? form.provider : 'other';
      const spec = PROVIDERS[provider];
      const auth = spec.auth.includes(form.auth) ? form.auth : 'password';
      const verifying = form.sslmode === 'verify-ca' || form.sslmode === 'verify-full';
      const ready = Boolean(String(form.host || '').trim() && String(form.username || '').trim());

      const authFields = [];
      if (auth === 'password') {
        authFields.push(field('password', 'Password', { type: 'password' }));
      } else if (auth === 'aws-iam') {
        authFields.push(
          field('awsRegion', 'AWS region', { helperText: 'Read from an RDS host name when empty (eu-central-1 in ...eu-central-1.rds.amazonaws.com)' }),
          field('awsAccessKeyId', 'Access key ID', {
            helperText: 'Optional. Empty: the AWS_* environment variables, or the profile below from ~/.aws/credentials (SSO profiles through the AWS CLI)',
          }),
          field('awsSecretAccessKey', 'Secret access key', { type: 'password', helperText: 'Kept in Studio\'s keystore only' }),
          field('awsSessionToken', 'Session token', { type: 'password', helperText: 'Only for temporary credentials' }),
          field('awsProfile', 'AWS profile', { helperText: 'Optional: a profile of ~/.aws/credentials or ~/.aws/config (default: AWS_PROFILE, then default)' }),
        );
      } else if (auth === 'gcp-iam') {
        authFields.push(
          field('gcloudPath', 'gcloud program', { helperText: 'Optional: the full path when gcloud is not on PATH. Sign in first with gcloud auth login' }),
        );
      } else if (auth === 'azure-entra') {
        authFields.push(field('azPath', 'az program', { helperText: 'Optional: the full path when az is not on PATH. Sign in first with az login' }));
      }

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Cloud PostgreSQL Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          { component: 'form', onSubmit: save, sx: { maxWidth: 520, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 } },
          h(Mui.TextField, {
            key: 'name',
            label: 'Connection Name',
            value: form.name,
            onChange: set('name'),
            size: 'small',
            required: true,
            error: Boolean(form.name) && !nameCheck.isValid,
            helperText: form.name && !nameCheck.isValid ? nameCheck.message : '',
          }),
          select(
            'provider',
            'Provider',
            Object.keys(PROVIDERS).map((id) => ({ value: id, label: PROVIDERS[id].label })),
            'Sets the TLS defaults and the sign-in choices',
          ),
          field('host', 'Host', { required: true, helperText: spec.hostHint }),
          ...notes.map((note, index) => h(Mui.Alert, { key: `note-${index}`, severity: 'info' }, note)),
          field('port', 'Port', { helperText: '5432 by default' }),
          picker('database', 'Database', databases, listDatabases, 'databases', 'postgres if empty'),
          select(
            'auth',
            'Sign-in',
            spec.auth.map((id) => ({ value: id, label: AUTH_LABELS[id] })),
            auth === 'password' ? 'A password kept in Studio\'s keystore' : 'A token is fetched for every new connection (tokens expire)',
          ),
          field('username', 'User', { required: true, helperText: USER_HINTS[auth] }),
          ...authFields,
          select('sslmode', 'SSL mode', SSL_OPTIONS, provider === 'gcp' ? 'Cloud SQL with its own CA: verify-ca (its certificate names the instance, not the host)' : 'Cloud servers: verify-full'),
          verifying && select('caSource', 'CA certificates', CA_OPTIONS, 'What the server certificate is checked against'),
          verifying &&
            form.caSource === 'file' &&
            field('sslrootcert', 'CA file', { required: true, helperText: 'Full path of a PEM file, e.g. the server-ca.pem of a Cloud SQL instance' }),
          picker('schema', 'Schema', schemas, listSchemas, 'schemas', 'public if empty. Unqualified names look here first, and dbt builds models here'),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            auth === 'password'
              ? 'Studio connects on its own (the driver is inside the extension). dbt uses the dbt-postgres adapter (Settings > dbt Core).'
              : 'dbt-postgres cannot fetch tokens itself: press "Get a token for dbt" before a dbt run. The token is kept in Studio\'s keystore and given to dbt as its password.',
          ),
          check &&
            h(
              Mui.Alert,
              { key: 'check', severity: check.readOnly ? 'warning' : 'success' },
              ...check.lines.map((line, index) => h(Mui.Box, { key: `line-${index}` }, line)),
            ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1, flexWrap: 'wrap' } },
            h(
              Mui.Button,
              { key: 'test', type: 'button', variant: 'contained', onClick: () => test(normalize(form)), disabled: isTesting || !ready },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              { key: 'check', type: 'button', variant: 'outlined', onClick: checkServer, disabled: !ipc || Boolean(busy) || !ready },
              busy === 'check' ? 'Checking...' : 'Check server',
            ),
            auth !== 'password' &&
              h(
                Mui.Button,
                {
                  key: 'token',
                  type: 'button',
                  variant: 'outlined',
                  onClick: tokenForDbt,
                  disabled: !ipc || Boolean(busy) || !ready || !String(form.name || '').trim(),
                },
                busy === 'token' ? 'Getting token...' : 'Get a token for dbt',
              ),
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#2F5D8A',
            Form: CloudPostgresForm,
            listDetails: (conn) =>
              `${(PROVIDERS[conn.provider] || PROVIDERS.other).short} · ${conn.host}:${conn.port || 5432}/${conn.database || 'postgres'}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user, password and token come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return conn.database || 'postgres';
              if (field === 'schema') return conn.schema || 'public';
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, forStorage, withProvider, PROVIDERS, descriptor },
    };
  },
);
