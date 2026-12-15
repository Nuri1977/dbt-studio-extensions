// UI half of the Apache Doris extension: the tile, form and icon of an
// Apache Doris connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.doris',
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
    const icon = 'data:image/svg+xml;base64,PHN2ZyBmaWxsPSIjNDQ0RkQ5IiByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU+QXBhY2hlIERvcmlzPC90aXRsZT48cGF0aCBkPSJNOC42NjYuMDAwMWMtLjUzNTUtLjAwNC0xLjA2OC4xMDcyLTEuNTI0MS4zMzg0LS4yMDcuMTA0OC0uNTc0OS4zODAyLS44MTc3LjYxMTgtMS4wMjc4Ljk4MDMtMS4yODc2IDIuNTEzOC0uNjU1MyAzLjg2NzkuMjA1LjQzOS41MDY4Ljc2OTQgMi44NDc2IDMuMTE2NiAyLjQ1MjcgMi40NTk0IDIuNjM1MiAyLjYyNTUgMi44ODUyIDIuNjI1OC4yNDQ2LjAwMDMuMzY0Ny0uMDk5IDEuNDQwOC0xLjE5LjkzNjctLjk0OTYgMS4yMzA2LTEuMjk5MiAxLjQ1MzYtMS43Mjg2LjU5NjYtMS4xNDkuNjQ4Ny0yLjA1MTMuMTc0LTMuMDE0LS4yMjY0LS40NTktLjQ4MTYtLjc1MTQtMS45MDEyLTIuMTc2LS45MDE4LS45MDUyLTEuNzkwNy0xLjc0OTYtMS45NzUxLTEuODc2NUMxMC4wNDg4LjIwMDUgOS4zNTQ4LjAwNTIgOC42NjYgMFpNMy41NTE4IDUuNTczN2MtLjIxNzYuMDAzMS0uNjA5Ny4wODUtLjYwOTcuMzI4NXYxMi4wOTA0bC4xNjQyLjE3NWMuMTEyMy4xMTk0LjI0OTguMTc0OC40MzQyLjE3NDguMjU0NSAwIC40NDM2LS4xNzM4IDMuMzQ5LTMuMDc4NiAyLjY4NjgtMi42ODYyIDMuMDc5LTIuOTA5IDMuMDc5MS0zLjMwNS4wMDAyLS4zOTYxLS4zOTI0LS42MTk0LTMuMDc4NC0zLjMwNi0yLjg2MTItMi44NjE5LTMuMDk2OC0zLjA3OS0zLjMzODQtMy4wNzlabTEzLjA5NjcuODYxYy0uMDQ4MS4wMTg0LS4xMTIuMTYzNi0uMTQxOC4zMjI1LS4wNzU2LjQwMy0uMzcxOSAxLjEwOS0uNjU3MiAxLjU2NjMtLjE0MDcuMjI1My0yLjIzOTIgMi4zOTU1LTUuMDQ5IDUuMjIxMi0yLjc1MTMgMi43NjY3LTQuOTEwNCA0Ljk5ODUtNS4wNDY4IDUuMjE2NS0uNDU1Mi43Mjc1LS41OTY3IDEuMzkwNS0uNDY4NCAyLjE5NjQuMjIyIDEuMzk0NyAxLjMyNjMgMi42ODEyIDIuNTQ4NiAyLjk2OTMuNDY2Ny4xMSAxLjYxOC4wOTI3IDIuMDMyOS0uMDMwNS4yMDg0LS4wNjIuNTI2LS4yMTEyLjcwNTUtLjMzMTguNTAyMy0uMzM3MyA5LjM0MS05LjA1NjIgOS42NDYzLTkuNTE1NC40NDktLjY3NTMuODM1Ni0xLjA3MTYuODM5NS0xLjk3NjItLjAwNTYtLjU5MzUtLjEzMDUtMS4xMTM4LTEuMDcxNS0yLjMwNi0uNTA5NC0uNjUyMy0zLjIzNDEtMy4zNzIzLTMuMzM4LTMuMzMyNFoiLz48L3N2Zz4=';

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
