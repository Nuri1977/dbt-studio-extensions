// UI half of the StarRocks extension: the tile, form and icon of a StarRocks
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.starrocks',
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
    const icon = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNTQiIGhlaWdodD0iNjIiIHZpZXdCb3g9IjAgMCA1NCA2MiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KPHBhdGggZD0iTTE2LjE3IDI3LjMzQzEyLjE3IDI0LjA2IDcuODEgMjAuNDUgNS40OCAxOC41MkwzLjg1IDE3LjE4QzIuNzIgMTYuMjUgMS44NSAxNC42IDMuNzUgMTMuNDdDNC41OCAxMyAxOC43OCA0LjgzIDI0IDEuOEMyNC45MTAxIDEuMjY3NDUgMjUuOTQ1NSAwLjk4Njc1NSAyNyAwLjk4Njc1NUMyOC4wNTQ1IDAuOTg2NzU1IDI5LjA4OTkgMS4yNjc0NSAzMCAxLjhMNDAgNy41OUM0MC4xODA4IDcuNjkzMTUgNDAuMzMxMiA3Ljg0MjMgNDAuNDM1NyA4LjAyMjMyQzQwLjU0MDMgOC4yMDIzNCA0MC41OTU0IDguNDA2ODIgNDAuNTk1NCA4LjYxNUM0MC41OTU0IDguODIzMTkgNDAuNTQwMyA5LjAyNzY3IDQwLjQzNTcgOS4yMDc2OUM0MC4zMzEyIDkuMzg3NzEgNDAuMTgwOCA5LjUzNjg2IDQwIDkuNjRMMTYuNTIgMjMuMTFDMTYuMTU4MyAyMy4zMTcgMTUuODUyNSAyMy42MDg5IDE1LjYyODcgMjMuOTYwNEMxNS40MDQ5IDI0LjMxMiAxNS4yNyAyNC43MTI3IDE1LjIzNTYgMjUuMTI4QzE1LjIwMTEgMjUuNTQzMyAxNS4yNjgyIDI1Ljk2MDcgMTUuNDMxIDI2LjM0NDNDMTUuNTkzOCAyNi43Mjc5IDE1Ljg0NzQgMjcuMDY2MiAxNi4xNyAyNy4zM1oiIGZpbGw9IiNGQUJGMDAiLz4KPHBhdGggZD0iTTIyIDM2Ljg4TDEyLjQ4IDUxLjQ1QzEyLjE0NzYgNTEuOTU2NSAxMS42MzM4IDUyLjMxNjUgMTEuMDQ0MyA1Mi40NTU5QzEwLjQ1NDcgNTIuNTk1NCA5LjgzNDEzIDUyLjUwMzggOS4zMSA1Mi4yTDMgNDguNTVDMi4wOTQ2MyA0OC4wMjczIDEuMzQxNTMgNDcuMjc3MiAwLjgxNTMyNCA0Ni4zNzM4QzAuMjg5MTE2IDQ1LjQ3MDUgMC4wMDgwNTkzMyA0NC40NDU0IDAgNDMuNEwwIDE5LjA4QzAuMDAwMzg0MjM0IDE4LjE1NTMgMC4yMTY2NDcgMTcuMjQzNSAwLjYzMTU3IDE2LjQxNzFDMS4wNDY0OSAxNS41OTA3IDEuNjQ4NjIgMTQuODcyNiAyLjM5IDE0LjMyQzAuNjkgMTUuNjMgMS4zOSAxNy4xIDIuNDkgMTguMDRMMjEuNTcgMzMuNzVDMjIuMDEyMSAzNC4xMjg4IDIyLjMgMzQuNjU2NiAyMi4zNzkzIDM1LjIzMzRDMjIuNDU4NSAzNS44MTAyIDIyLjMyMzYgMzYuMzk2IDIyIDM2Ljg4WiIgZmlsbD0iIzMzODM5MyIvPgo8cGF0aCBkPSJNMzcuODMgMzUuMTFMNDguNTIgNDMuOTJMNTAuMTUgNDUuMjZDNTEuMjggNDYuMiA1Mi4xNSA0Ny44NSA1MC4yNSA0OC45OEM0OS40MiA0OS40NyAzNS4yNSA1Ny42MiAyOS45OCA2MC42NUMyOS4wNzM5IDYxLjE2NzQgMjguMDQ4NCA2MS40Mzk1IDI3LjAwNSA2MS40Mzk1QzI1Ljk2MTYgNjEuNDM5NSAyNC45MzYyIDYxLjE2NzQgMjQuMDMgNjAuNjVMMTQgNTQuODZDMTMuODE5NCA1NC43NTU1IDEzLjY2OTQgNTQuNjA1MyAxMy41NjUxIDU0LjQyNDVDMTMuNDYwOSA1NC4yNDM3IDEzLjQwNiA1NC4wMzg3IDEzLjQwNiA1My44M0MxMy40MDYgNTMuNjIxMyAxMy40NjA5IDUzLjQxNjMgMTMuNTY1MSA1My4yMzU1QzEzLjY2OTQgNTMuMDU0NyAxMy44MTk0IDUyLjkwNDUgMTQgNTIuOEwzNy40OCAzOS4zNEMzNy44NDE3IDM5LjEzMTggMzguMTQ3NSAzOC44Mzg5IDM4LjM3MTIgMzguNDg2NUMzOC41OTQ4IDM4LjEzNDEgMzguNzI5NiAzNy43MzI3IDM4Ljc2NDEgMzcuMzE2OEMzOC43OTg1IDM2LjkwMDggMzguNzMxNSAzNi40ODI3IDM4LjU2ODggMzYuMDk4NEMzOC40MDYxIDM1LjcxNCAzOC4xNTI2IDM1LjM3NDkgMzcuODMgMzUuMTFaIiBmaWxsPSIjMzM4MzkzIi8+CjxwYXRoIGQ9Ik0zMiAyNS41N0w0MS41MiAxMUM0MS44NTI0IDEwLjQ5MzUgNDIuMzY2MiAxMC4xMzM2IDQyLjk1NTcgOS45OTQwN0M0My41NDUzIDkuODU0NTggNDQuMTY1OSA5Ljk0NjE3IDQ0LjY5IDEwLjI1TDUxIDEzLjlDNTEuOTA5NCAxNC40MTggNTIuNjY1OCAxNS4xNjcxIDUzLjE5MjcgMTYuMDcxNUM1My43MTk1IDE2Ljk3NTkgNTMuOTk4IDE4LjAwMzQgNTQgMTkuMDVWNDMuMzdDNTMuOTk5NiA0NC4yOTQ3IDUzLjc4MzMgNDUuMjA2NSA1My4zNjg0IDQ2LjAzMjlDNTIuOTUzNSA0Ni44NTkzIDUyLjM1MTQgNDcuNTc3NCA1MS42MSA0OC4xM0M1My4zMSA0Ni44MiA1Mi42MSA0NS4zNSA1MS41MSA0NC40MUwzMi40MyAyOC42OUMzMS45ODg2IDI4LjMxMjkgMzEuNzAxIDI3Ljc4NjkgMzEuNjIxOCAyNy4yMTE4QzMxLjU0MjUgMjYuNjM2NyAzMS42NzcxIDI2LjA1MjUgMzIgMjUuNTdaIiBmaWxsPSIjMzM4MzkzIi8+Cjwvc3ZnPgo=';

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
