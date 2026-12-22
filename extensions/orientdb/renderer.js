// UI half of the OrientDB extension: the tile, form and icon of an OrientDB
// connection over the HTTP REST API. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.orientdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for OrientDB, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'orientdb',
      displayName: 'OrientDB',
      aliases: ['orient', 'orientdb-sql'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 2480;
    const DEFAULT_USER = 'root';

    // A plain tile drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk9yaWVudERCPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjRTI3MzFFIi8+PGcgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuMSIgb3BhY2l0eT0iMC44NSI+PGxpbmUgeDE9IjYiIHkxPSI2IiB4Mj0iMTIiIHkyPSI0LjUiLz48bGluZSB4MT0iMTIiIHkxPSI0LjUiIHgyPSIxOCIgeTI9IjYuNSIvPjwvZz48ZyBmaWxsPSIjRkZGRkZGIiBvcGFjaXR5PSIwLjkiPjxjaXJjbGUgY3g9IjYiIGN5PSI2IiByPSIxLjYiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjQuNSIgcj0iMS42Ii8+PGNpcmNsZSBjeD0iMTgiIGN5PSI2LjUiIHI9IjEuNiIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+T1I8L3RleHQ+PC9zdmc+Cg==';

    const LIST_CHANNEL = 'orientdb:list-databases';
    const INFO_CHANNEL = 'orientdb:server-info';

    const emptyConnection = (name) => ({
      type: 'orientdb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      username: DEFAULT_USER,
      password: '',
      database: '',
      showSystemClasses: false,
    });

    // A pasted URL fills Host, Port, TLS and, when it names one, the
    // database: http://db.example:2480/connect/demo, or OrientDB Studio's
    // address http://db.example:2480/studio/index.html#/database/demo/browse,
    // becomes host db.example, port 2480, TLS off, database demo.
    const fromUrl = (text) => {
      const match = /^(https?):\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/i.exec(String(text || '').trim());
      if (!match) return null;
      const secure = match[1].toLowerCase() === 'https';
      const result = { host: match[2].replace(/^\[(.*)\]$/, '$1'), port: match[3] ? Number(match[3]) : DEFAULT_PORT, ssl: secure };
      const named = (path) => {
        const parts = String(path || '').split('/').filter(Boolean);
        return parts.length >= 2 && ['connect', 'database', 'command', 'query'].includes(parts[0]) ? decodeURIComponent(parts[1]) : null;
      };
      const database = named(match[4]) || named(match[5]);
      if (database) result.database = database;
      return result;
    };

    // What is saved: trimmed text, numbers as numbers.
    const normalize = (form) => {
      const url = fromUrl(form.host);
      const result = {
        ...form,
        type: 'orientdb',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        ssl: Boolean(form.ssl),
        showSystemClasses: Boolean(form.showSystemClasses),
      };
      if (url) Object.assign(result, url);
      result.trustServerCertificate = Boolean(result.ssl && form.trustServerCertificate);
      result.username = String(result.username || '').trim() || DEFAULT_USER;
      result.password = result.password == null ? '' : String(result.password);
      return result;
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // password removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    const infoText = (info) => (info && info.summary) || 'OrientDB';

    // Set by activate: how the form asks the main half for databases and
    // server info.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ConnectionForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'orientdb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [items, setItems] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [asking, setAsking] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore. Missing on Studio builds without it.
      const secure = typeof studio.useSecureStorage === 'function' ? studio.useSecureStorage() : null;
      const { data: existing = [] } = studio.useGetConnections();
      const { validateName } = studio.useConnectionNameValidation(existing, connection && connection.id);
      const nameCheck = validateName(form.name);

      const toSave = () => normalize(form);

      // Asks the main half what the server is (version, Java, database and
      // its classes) and shows it in one line.
      const askInfo = async (prefix) => {
        if (!ipc) return;
        setAsking(true);
        try {
          const answer = await ipc.invoke(INFO_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: prefix ? 'success' : 'error', text: `${prefix || ''}Server info: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({ severity: 'success', text: `${prefix || ''}${infoText(answer.info)}` });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Server info: ${(error && error.message) || error}` });
        } finally {
          setAsking(false);
        }
      };

      const done = (message) => ({
        onSuccess: () => navigate('/app/connections'),
        onError: (error) => setStatus({ severity: 'error', text: `${message}: ${(error && error.message) || error}` }),
      });
      const { mutate: create, isLoading: isCreating } = studio.useConfigureConnection(done('Could not save'));
      const { mutate: update, isLoading: isUpdating } = studio.useUpdateConnection(done('Could not update'));
      const { mutate: test, isLoading: isTesting } = studio.useTestConnection({
        onSuccess: (ok) => {
          if (ok === true) askInfo('Connected. ');
          else setStatus({ severity: 'error', text: 'OrientDB did not answer.' });
        },
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };
      // A pasted URL fills Host, Port, TLS (and the database) at once.
      const setHost = (event) => {
        const { value } = event.target;
        setStatus(null);
        const url = fromUrl(value);
        setForm((previous) => (url ? { ...previous, ...url } : { ...previous, host: value }));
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
          setStatus({ severity: 'error', text: `Could not store the login: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the databases.
      const list = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setItems(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list databases: ${(error && error.message) || error}` });
        } finally {
          setListing(false);
        }
      };

      function checkbox(name, label) {
        return h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });
      }

      const renderField = (spec) =>
        h(Mui.TextField, {
          key: spec.name,
          label: spec.label,
          value: form[spec.name] == null ? '' : form[spec.name],
          onChange: spec.onChange || set(spec.name),
          size: 'small',
          type: spec.type,
          required: spec.required,
          helperText: spec.helperText,
        });

      const reachable = Boolean(String(form.host || '').trim());

      const databaseRow = h(
        Mui.Box,
        { key: 'database-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
        h(Mui.Autocomplete, {
          freeSolo: true,
          options: items,
          inputValue: form.database == null ? '' : String(form.database),
          onInputChange: (_event, value) => change('database', value || ''),
          sx: { flex: 1 },
          renderInput: (params) =>
            h(Mui.TextField, {
              ...params,
              label: 'Database',
              size: 'small',
              helperText: 'Where queries run, and the only database in the Data tree. Empty: the Data tree shows every database you may read, and a query must name its class as <database>.<class>.',
            }),
        }),
        h(
          Mui.Button,
          {
            key: 'list',
            type: 'button',
            size: 'small',
            variant: 'outlined',
            onClick: list,
            disabled: !ipc || listing || !reachable,
            sx: { mt: 0.5, whiteSpace: 'nowrap' },
          },
          listing ? 'Listing...' : 'List databases',
        ),
      );

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'OrientDB Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, onChange: setHost, helperText: 'A host name; a pasted http:// or https:// URL fills Port and TLS too' }),
          renderField({ name: 'port', label: 'Port', helperText: 'HTTP port, 2480 by default (2424 is the binary port, not used here)' }),
          checkbox('ssl', 'Use TLS (https)'),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          renderField({ name: 'username', label: 'User', required: true, helperText: 'A server user such as root, or a user of the database' }),
          renderField({ name: 'password', label: 'Password', type: 'password' }),
          databaseRow,
          checkbox('showSystemClasses', 'Show system classes in the Data tree (V, E, OUser, ORole, OFunction, ...)'),
          h(
            Mui.Alert,
            { key: 'api-note', severity: 'info' },
            "Studio talks to OrientDB over its HTTP REST API; nothing else is installed. Queries are OrientDB SQL, such as SELECT name, out('Bought').title FROM Customer or MATCH. Vertex, edge and document classes show in the Data tree. There is no dbt adapter for OrientDB, so this connection has no dbt profile.",
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Box,
            { key: 'buttons', sx: { display: 'flex', gap: 1 } },
            h(
              Mui.Button,
              {
                key: 'test',
                type: 'button',
                variant: 'contained',
                onClick: () => test(toSave()),
                disabled: isTesting || asking || !reachable,
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              {
                key: 'info',
                type: 'button',
                variant: 'outlined',
                onClick: () => askInfo(''),
                disabled: !ipc || asking || !reachable,
              },
              asking ? 'Asking...' : 'Server info',
            ),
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
            accentColor: '#E2731E',
            Form: ConnectionForm,
            listDetails: (conn) =>
              `${conn.ssl ? 'https://' : ''}${conn.host}:${conn.port || DEFAULT_PORT}${conn.database ? `/${conn.database}` : ''}`,
            // No dbt profile and no Rosetta: nothing is set before a dbt or
            // Rosetta command.
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, fromUrl, infoText },
    };
  },
);
