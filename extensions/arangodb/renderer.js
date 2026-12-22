// UI half of the ArangoDB extension: the tile, form and icon of an ArangoDB
// connection over the HTTP API. A plain script in AMD shape, written without
// a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.arangodb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for ArangoDB, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'arangodb',
      displayName: 'ArangoDB',
      aliases: ['arango', 'aql', 'arangograph'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 8529;
    const DEFAULT_USER = 'root';

    // A plain tile drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFyYW5nb0RCPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjNUE4RjI5Ii8+PGcgZmlsbD0iI0ZGRkZGRiIgb3BhY2l0eT0iMC44Ij48cmVjdCB4PSI0LjUiIHk9IjQiIHdpZHRoPSI0IiBoZWlnaHQ9IjMiIHJ4PSIwLjgiLz48cmVjdCB4PSIxMCIgeT0iNCIgd2lkdGg9IjQiIGhlaWdodD0iMyIgcng9IjAuOCIvPjxjaXJjbGUgY3g9IjE3LjUiIGN5PSI1LjUiIHI9IjEuNiIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+QVI8L3RleHQ+PC9zdmc+Cg==';

    const AUTH_OPTIONS = [
      {
        value: 'basic',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true, helperText: 'root by default' },
          { name: 'password', label: 'Password', type: 'password' },
        ],
      },
      {
        value: 'jwt',
        label: 'JSON Web Token (JWT)',
        fields: [{ name: 'token', label: 'JWT', type: 'password', required: true, helperText: 'Sent as "Authorization: bearer <token>". A user token from POST /_open/auth lasts one hour by default.' }],
      },
      { value: 'none', label: 'No sign-in (authentication switched off on the server)', fields: [] },
    ];

    const authFieldsOf = (authType) => {
      const option = AUTH_OPTIONS.find((item) => item.value === authType) || AUTH_OPTIONS[0];
      return option.fields;
    };

    const LIST_CHANNEL = 'arangodb:list-databases';
    const INFO_CHANNEL = 'arangodb:server-info';

    const emptyConnection = (name) => ({
      type: 'arangodb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      authType: 'basic',
      username: DEFAULT_USER,
      password: '',
      token: '',
      database: '',
    });

    // A pasted URL fills Host, Port and TLS: https://abc.arangodb.cloud:8529
    // becomes host abc.arangodb.cloud, port 8529, TLS on.
    const fromUrl = (text) => {
      const match = /^(https?):\/\/(?:[^@/?#]*@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d+))?/i.exec(String(text || '').trim());
      if (!match) return null;
      const secure = match[1].toLowerCase() === 'https';
      return { host: match[2].replace(/^\[(.*)\]$/, '$1'), port: match[3] ? Number(match[3]) : DEFAULT_PORT, ssl: secure };
    };

    // What is saved: trimmed text, numbers as numbers, and no secret of a
    // sign-in that is not chosen.
    const normalize = (form) => {
      const url = fromUrl(form.host);
      const result = {
        ...form,
        type: 'arangodb',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        ssl: Boolean(form.ssl),
      };
      if (url) Object.assign(result, url);
      result.trustServerCertificate = Boolean(result.ssl && form.trustServerCertificate);
      result.authType = AUTH_OPTIONS.some((option) => option.value === result.authType) ? result.authType : 'basic';
      if (result.authType === 'basic') {
        result.username = String(result.username || '').trim() || DEFAULT_USER;
        result.token = '';
      } else if (result.authType === 'jwt') {
        result.token = String(result.token || '').trim().replace(/^bearer\s+/i, '');
        result.username = '';
        result.password = '';
      } else {
        result.username = '';
        result.password = '';
        result.token = '';
      }
      return result;
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>, db-token-<name>), the way Studio's own forms do on
    // save. A sign-in without a secret removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const fields = authFieldsOf(conn.authType).map((field) => field.name);
      await put(fields.includes('username') ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(fields.includes('password') ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(fields.includes('token') ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
    };

    const infoText = (info) => (info && info.summary) || 'ArangoDB';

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
        ...(saved && saved.type === 'arangodb' ? saved : {}),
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

      const authType = AUTH_OPTIONS.some((option) => option.value === form.authType) ? form.authType : AUTH_OPTIONS[0].value;
      const authFields = authFieldsOf(authType);
      const toSave = () => normalize({ ...form, authType });

      // Asks the main half what the server is (version, license, role,
      // storage engine, database) and shows it in one line.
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
          else setStatus({ severity: 'error', text: 'ArangoDB did not answer.' });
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
      // A pasted URL fills Host, Port and TLS at once.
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

      const reachable = Boolean(String(form.host || '').trim()) && authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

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
              helperText: 'Where queries run, and the only database in the Data tree. Empty: queries run in _system, and the Data tree shows every database you may use.',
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
          title: 'ArangoDB Connection',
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
          renderField({ name: 'port', label: 'Port', helperText: 'HTTP port, 8529 by default' }),
          checkbox('ssl', 'Use TLS (https)'),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          databaseRow,
          h(
            Mui.Alert,
            { key: 'api-note', severity: 'info' },
            'Studio talks to ArangoDB over its HTTP API; nothing else is installed. Queries are AQL, such as FOR f IN flights FILTER f.carrier == "TK" RETURN f. Collections, edge collections, views and named graphs show in the Data tree. There is no dbt adapter for ArangoDB, so this connection has no dbt profile.',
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
            accentColor: '#5A8F29',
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
      internals: { storeLogin, emptyConnection, normalize, fromUrl, infoText, AUTH_OPTIONS },
    };
  },
);
