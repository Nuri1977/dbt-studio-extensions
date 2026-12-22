// UI half of the Apache Doris extension: the tile, form and icon of an
// Apache Doris connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.doris',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'doris',
      displayName: 'Apache Doris',
      aliases: ['apache-doris'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'doris',
    };

    // The Apache Doris mark, from Simple Icons 16.41.0 (simpleicons.org, icon
    // "apachedoris", taken from apache.org/logos; Apache-2.0), in the Apache
    // Doris brand colour #444FD9.
    const icon = 'data:image/png;base64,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';

    const DEFAULT_PORT = 9030;
    const DEFAULT_CATALOG = 'internal';

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'Host',
        required: true,
        helperText: 'The FE (frontend) host. Local all-in-one container: localhost',
      },
      { name: 'port', label: 'Port', helperText: 'The FE query port, 9030 by default' },
      { name: 'username', label: 'User', required: true, helperText: 'root on a new cluster' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'Empty for root on a new cluster' },
      {
        name: 'catalog',
        label: 'Catalog',
        helperText: 'internal for Doris tables; an external catalog (Hive, Iceberg, ...) by name. dbt builds in internal',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'doris',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      username: 'root',
      password: '',
      catalog: DEFAULT_CATALOG,
      database: '',
      ssl: false,
      trustServerCertificate: false,
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-<field>-<name>), the way Studio's own forms do
    // on save. An empty value is removed. Doris has no schemas inside a
    // database, so dbname and schema are both the database.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.database, schema: conn.database };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const DorisForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'doris' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [databases, setDatabases] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) =>
          setStatus(
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Apache Doris did not answer.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: checked }));
      };

      const toSave = () => ({
        ...form,
        type: 'doris',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        username: String(form.username || '').trim(),
        catalog: String(form.catalog || '').trim() || DEFAULT_CATALOG,
        database: String(form.database || '').trim(),
        ssl: Boolean(form.ssl),
        trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the catalog's databases.
      const listDatabases = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('doris:list-databases', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setDatabases(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      // The picker needs the server and the login, not yet a database.
      const reachable = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const required = reachable && Boolean(String(form.database || '').trim());
      const databaseChoices =
        databases.includes(form.database) || !form.database ? databases : [form.database, ...databases];
      const databaseHelp = 'dbt builds models here (Doris has no schemas inside a database)';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Doris Connection',
          imageSource: icon,
          onClose: onCancel,
          onSave: save,
          isLoading: isStoring || isCreating || isUpdating,
        }),
        h(
          Mui.Box,
          {
            component: 'form',
            onSubmit: save,
            sx: { maxWidth: 500, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 },
          },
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
          ...SERVER_FIELDS.map(renderField),
          h(
            Mui.Box,
            { key: 'database-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            databaseChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'database',
                    select: true,
                    label: 'Database',
                    value: form.database || '',
                    onChange: set('database'),
                    size: 'small',
                    required: true,
                    sx: { flex: 1 },
                    helperText: databaseHelp,
                  },
                  ...databaseChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'database',
                  label: 'Database',
                  value: form.database || '',
                  onChange: set('database'),
                  size: 'small',
                  required: true,
                  sx: { flex: 1 },
                  helperText: databaseHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-databases',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listDatabases,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'ssl',
            label: 'Use TLS',
            control: h(Mui.Checkbox, { checked: Boolean(form.ssl), onChange: toggle('ssl'), size: 'small' }),
          }),
          form.ssl &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Trust the server certificate (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own. dbt also needs the dbt-doris adapter (Settings > dbt Core).',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !required,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    return {
      activate(api) {
        ipc = api.ipc || null;
        // The tile on the add-connection screen, the form, and how the
        // connection shows in lists. Removed again when the extension is
        // disabled.
        api.connections.register({
          descriptor,
          ui: {
            icon,
            accentColor: '#444FD9',
            Form: DorisForm,
            listDetails: (conn) => {
              const catalog = conn.catalog && conn.catalog !== DEFAULT_CATALOG ? `${conn.catalog}.` : '';
              return `${conn.host}:${conn.port || DEFAULT_PORT}/${catalog}${conn.database || ''}`;
            },
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name and password come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) =>
              field === 'dbname' || field === 'schema' ? (conn.database == null ? '' : String(conn.database)) : '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection },
    };
  },
);
