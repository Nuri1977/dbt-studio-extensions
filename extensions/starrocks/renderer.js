// UI half of the StarRocks extension: the tile, form and icon of a StarRocks
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.starrocks',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'starrocks',
      displayName: 'StarRocks',
      aliases: ['sr'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'starrocks',
    };

    // StarRocks' logo (the StarRocks mark), from Apache Superset's set of
    // database logos (github.com/apache/superset), at 256 px.
    const icon = 'data:image/png;base64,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';

    const DEFAULT_PORT = 9030;
    const DEFAULT_CATALOG = 'default_catalog';

    const SERVER_FIELDS = [
      {
        name: 'host',
        label: 'Host',
        required: true,
        helperText: 'The FE (frontend) host. Local allin1 container: localhost',
      },
      { name: 'port', label: 'Port', helperText: 'The FE query port, 9030 by default' },
      { name: 'username', label: 'User', required: true, helperText: 'root on a new cluster' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'Empty for root on a new cluster' },
      {
        name: 'catalog',
        label: 'Catalog',
        helperText: 'default_catalog for StarRocks tables; an external catalog (Hive, Iceberg, ...) by name',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'starrocks',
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
    // on save. An empty value is removed. StarRocks has no schemas inside a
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
    const StarRocksForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'starrocks' ? saved : {}),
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
              : { severity: 'error', text: 'StarRocks did not answer.' },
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
        type: 'starrocks',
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
          const answer = await ipc.invoke('starrocks:list-databases', toSave());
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
      const databaseHelp = 'dbt builds models here (StarRocks has no schemas inside a database)';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'StarRocks Connection',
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
            'Studio connects on its own. dbt also needs the dbt-starrocks adapter (Settings > dbt Core).',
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
            accentColor: '#3D59F9',
            Form: StarRocksForm,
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
