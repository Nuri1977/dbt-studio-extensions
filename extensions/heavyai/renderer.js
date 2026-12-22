// UI half of the HEAVY.AI extension: the tile, form and icon of a HEAVY.AI
// (HeavyDB) connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.heavyai',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for HEAVY.AI,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'heavyai',
      displayName: 'HEAVY.AI',
      aliases: ['heavydb', 'omnisci', 'omniscidb', 'mapd'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
    };

    const DEFAULT_PORT = 6278;
    const DEFAULT_USER = 'admin';
    const LIST_CHANNEL = 'heavyai:list-databases';

    // A plain mark drawn for this extension (assets/logo.svg), not HEAVY.AI's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+SEVBVlkuQUkgKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iIzFGNEU3OSIvPjxnIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4yMiI+PHJlY3QgeD0iMjIiIHk9IjkyIiB3aWR0aD0iMTQiIGhlaWdodD0iMTQiIHJ4PSIzIi8+PHJlY3QgeD0iNDIiIHk9IjkyIiB3aWR0aD0iMTQiIGhlaWdodD0iMTQiIHJ4PSIzIi8+PHJlY3QgeD0iNjIiIHk9IjkyIiB3aWR0aD0iMTQiIGhlaWdodD0iMTQiIHJ4PSIzIi8+PHJlY3QgeD0iODIiIHk9IjkyIiB3aWR0aD0iMTQiIGhlaWdodD0iMTQiIHJ4PSIzIi8+PC9nPjx0ZXh0IHg9IjY0IiB5PSI3NiIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNTAiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPkh2PC90ZXh0Pjwvc3ZnPgo=';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The HeavyDB server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'Its HTTP port: 6278 by default (not the binary port 6274)' },
      { name: 'username', label: 'User', helperText: 'admin on a new server' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'HyperInteractive on a new server, until it is changed' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'httpPath',
        label: 'HTTP path',
        helperText: 'Optional: the path when a proxy serves HeavyDB under one. Empty: /',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: Studio asks the server to interrupt a query that runs longer. Empty or 0: none',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'heavyai',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      database: '',
      username: DEFAULT_USER,
      password: '',
      https: false,
      trustServerCertificate: false,
      httpPath: '',
      queryTimeout: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => {
      const seconds = Number(form.queryTimeout);
      const secure = form.https === true;
      return {
        ...form,
        type: 'heavyai',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        username: String(form.username || '').trim() || DEFAULT_USER,
        https: secure,
        trustServerCertificate: secure && form.trustServerCertificate === true,
        httpPath: String(form.httpPath || '').trim(),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value is removed.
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

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const HeavyForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'heavyai' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'HeavyDB did not answer.' }),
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

      const toSave = () => normalize(form);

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

      // Asks the main half for the databases the user can open.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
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

      const checkbox = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: form[name] === true, onChange: set(name), size: 'small' }),
        });

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form.database || '';
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = 'Queries and the Data tree work in this database (heavyai, or omnisci on older servers). Empty: the user\'s default database';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'HEAVY.AI Connection',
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
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'database',
                    select: true,
                    label: 'Database',
                    value: current,
                    onChange: set('database'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  h(Mui.MenuItem, { key: '', value: '' }, '(the user\'s default database)'),
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'database',
                  label: 'Database',
                  value: current,
                  onChange: set('database'),
                  size: 'small',
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-databases',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          checkbox('https', 'Use HTTPS'),
          form.https === true ? checkbox('trustServerCertificate', 'Trust the server certificate (self-signed)') : null,
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced ? ADVANCED_FIELDS.map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio talks to HeavyDB over its HTTP port with HeavyDB\'s own Thrift API, from a client inside the extension: nothing to install. Queries are HeavyDB SQL, one database per connection; a script runs statement by statement. Stop asks the server to interrupt the query. There is no dbt adapter for HEAVY.AI, so this connection has no dbt profile.',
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
            accentColor: '#1F4E79',
            Form: HeavyForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}${conn.database ? `/${conn.database}` : ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, SERVER_FIELDS, ADVANCED_FIELDS },
    };
  },
);
