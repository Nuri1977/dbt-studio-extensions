// UI half of the Azure Cosmos DB extension: the tile, form and icon of a
// Cosmos DB for NoSQL connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.cosmosdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Cosmos DB for NoSQL, so the connection has no dbt profile.
    const descriptor = {
      type: 'cosmosdb',
      displayName: 'Azure Cosmos DB',
      aliases: ['cosmos', 'azure-cosmos-db', 'cosmosdb-nosql', 'documentdb'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    // The emulator's endpoint and account key, as Microsoft publishes them
    // for local use.
    const EMULATOR_ENDPOINT = 'http://localhost:8081/';
    const EMULATOR_KEY = 'C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw==';

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkF6dXJlIENvc21vcyBEQjwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzE1NjVDMCIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PGNpcmNsZSBjeD0iMTIiIGN5PSI3IiByPSIzLjIiLz48cGF0aCBkPSJNNi41IDdoMTEiLz48L2c+PHRleHQgeD0iMTIiIHk9IjE5LjUiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjkiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPkNPPC90ZXh0Pjwvc3ZnPgo=';

    const emptyConnection = (name) => ({
      type: 'cosmosdb',
      name: name || '',
      endpoint: '',
      accountKey: '',
      database: '',
      trustServerCertificate: false,
    });

    // An endpoint without a scheme is taken as https://.
    const isHttps = (endpoint) => {
      const text = String(endpoint || '').trim();
      return Boolean(text) && (/^https:\/\//i.test(text) || !/^[a-z]+:\/\//i.test(text));
    };

    // What is saved: trimmed text; an endpoint without a scheme gets https://.
    const normalize = (form) => {
      let endpoint = String(form.endpoint || '').trim();
      if (endpoint && !/^[a-z]+:\/\//i.test(endpoint)) endpoint = `https://${endpoint}`;
      return {
        ...form,
        type: 'cosmosdb',
        endpoint,
        accountKey: String(form.accountKey || '').trim(),
        database: String(form.database || '').trim(),
        trustServerCertificate: Boolean(isHttps(endpoint) && form.trustServerCertificate),
      };
    };

    // Puts the account key in Studio's keystore (db-password-<name>), the
    // way Studio's own forms keep a password.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const key = conn.accountKey == null ? '' : String(conn.accountKey);
      if (key && secure.setDatabasePassword) await secure.setDatabasePassword(key, conn.name);
      else if (!key && secure.deleteDatabasePassword) await secure.deleteDatabasePassword(conn.name);
    };

    // Set by activate: how the form asks the main half for the databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const CosmosForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'cosmosdb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [databases, setDatabases] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'Cosmos DB did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => change(field, event.target.value);
      const toSave = () => normalize(form);

      // Fills in the emulator's endpoint (if empty) and its published key.
      const useEmulator = () => {
        setStatus(null);
        setForm((previous) => ({ ...previous, endpoint: previous.endpoint || EMULATOR_ENDPOINT, accountKey: EMULATOR_KEY }));
      };

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the key: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      const listDatabases = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('cosmosdb:list-databases', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setDatabases(answer.items);
            setStatus({
              severity: answer.items.length ? 'success' : 'info',
              text: answer.items.length ? `Databases: ${answer.items.join(', ')}` : 'The account has no databases yet.',
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      const reachable = Boolean(String(form.endpoint || '').trim()) && Boolean(String(form.accountKey || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Azure Cosmos DB Connection',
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
          h(Mui.TextField, {
            key: 'endpoint',
            label: 'Endpoint URI',
            value: form.endpoint,
            onChange: set('endpoint'),
            size: 'small',
            required: true,
            helperText: 'Azure: https://<account>.documents.azure.com:443/ . Emulator: http://localhost:8081/ (or https:// when it runs with HTTPS)',
          }),
          h(Mui.TextField, {
            key: 'accountKey',
            label: 'Account key',
            type: 'password',
            value: form.accountKey,
            onChange: set('accountKey'),
            size: 'small',
            required: true,
            helperText: 'The primary or secondary key (a read-only key is enough to browse and query)',
          }),
          h(
            Mui.Button,
            { key: 'emulator', type: 'button', size: 'small', variant: 'text', onClick: useEmulator, sx: { alignSelf: 'flex-start' } },
            "Use the emulator's key",
          ),
          isHttps(form.endpoint) &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Accept a self-signed certificate (the emulator over HTTPS; not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: (event) => change('trustServerCertificate', event.target.checked),
                size: 'small',
              }),
            }),
          h(
            Mui.Box,
            { key: 'database-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(Mui.Autocomplete, {
              freeSolo: true,
              options: databases,
              inputValue: form.database == null ? '' : String(form.database),
              onInputChange: (_event, value) => change('database', value || ''),
              sx: { flex: 1 },
              renderInput: (params) =>
                h(Mui.TextField, {
                  ...params,
                  label: 'Database (optional)',
                  size: 'small',
                  helperText: 'With a database, queries can name a container alone (FROM flights f) and the Data tree shows only it',
                }),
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
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the Cosmos DB REST API, signing each request with the account key, with no SDK to install. The SQL Editor and notebooks run Cosmos DB SQL (SELECT * FROM flights f); the container is the one FROM names. There is no maintained dbt adapter for Cosmos DB for NoSQL, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            isTesting ? 'Testing...' : 'Test Connection',
          ),
        ),
      );
    };

    const listDetails = (conn) => {
      const endpoint = String(conn.endpoint || '').replace(/\/+$/, '');
      return conn.database ? `${endpoint} · ${conn.database}` : endpoint;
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
            accentColor: '#1565C0',
            Form: CosmosForm,
            listDetails,
            // No dbt profile, so no fields to set before dbt runs.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, listDetails, isHttps, EMULATOR_KEY },
    };
  },
);
