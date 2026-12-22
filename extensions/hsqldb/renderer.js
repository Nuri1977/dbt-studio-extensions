// UI half of the HyperSQL (HSQLDB) extension: the tile, form and icon of a
// HyperSQL server connection (Server over HSQL, or WebServer over HTTP). A
// plain script in AMD shape, written without a build step so the extension
// installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.hsqldb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for HyperSQL,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'hsqldb',
      displayName: 'HyperSQL (HSQLDB)',
      aliases: ['hsqldb', 'hypersql', 'hsql'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
    };

    // HyperSQL's own defaults: Server 9001 (554 with TLS), WebServer 80 (443).
    const DEFAULT_PORTS = { hsql: 9001, hsqls: 554, http: 80, https: 443 };
    const DEFAULT_USER = 'SA';
    const LIST_CHANNEL = 'hsqldb:list-schemas';
    const MODES = [
      { value: 'hsql', label: 'HSQL: HyperSQL Server (hsql://, port 9001)' },
      { value: 'http', label: 'HTTP: HyperSQL WebServer (http://, port 80)' },
    ];

    // A plain mark drawn for this extension (assets/logo.svg), not HyperSQL's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+SHlwZXJTUUwgKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iIzFGNUU4QyIvPjxwYXRoIGQ9Ik0yMiAzMCBIMTA2IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS1vcGFjaXR5PSIwLjI1IiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0yMiAxMDAgSDEwNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utb3BhY2l0eT0iMC4yNSIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48dGV4dCB4PSI2NCIgeT0iODIiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjQ2IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZmZmZmZmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5IUzwvdGV4dD48L3N2Zz4K';

    const schemeOf = (conn) => `${conn.protocol === 'http' ? 'http' : 'hsql'}${conn.tls === true ? 's' : ''}`;

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The HyperSQL server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'Server 9001 (554 with TLS), WebServer 80 (443 with TLS) by default' },
      {
        name: 'database',
        label: 'Database',
        helperText: "The alias the server gives the database (server.dbname.0), such as demo. Empty: the server's default database",
      },
      { name: 'username', label: 'User', helperText: 'SA on a new database' },
      { name: 'password', label: 'Password', type: 'password' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'javaPath',
        label: 'Java executable',
        helperText: 'Optional: a java program or a JDK/JRE folder (Java 11 or later). Empty: JAVA_HOME, then java on PATH',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: HyperSQL ends a statement that runs longer. Empty or 0: none',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'hsqldb',
      name: name || '',
      protocol: 'hsql',
      tls: false,
      host: 'localhost',
      port: DEFAULT_PORTS.hsql,
      database: 'demo',
      schema: '',
      username: DEFAULT_USER,
      password: '',
      javaPath: '',
      queryTimeout: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => {
      const seconds = Number(form.queryTimeout);
      const protocol = form.protocol === 'http' ? 'http' : 'hsql';
      const tls = form.tls === true;
      return {
        ...form,
        type: 'hsqldb',
        protocol,
        tls,
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORTS[schemeOf({ protocol, tls })],
        database: String(form.database || '').trim(),
        schema: String(form.schema || '').trim(),
        username: String(form.username || '').trim(),
        javaPath: String(form.javaPath || '').trim(),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
      };
    };

    // A change of mode or TLS moves the port along when it was the old
    // mode's default (or empty); a port the user typed stays.
    const withMode = (form, change) => {
      const next = { ...form, ...change };
      const before = DEFAULT_PORTS[schemeOf(form)];
      const port = String(form.port == null ? '' : form.port).trim();
      if (!port || Number(port) === before) next.port = DEFAULT_PORTS[schemeOf(next)];
      return next;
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

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const HsqldbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'hsqldb' ? saved : {}),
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'HyperSQL did not answer.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) =>
          field === 'protocol' || field === 'tls' ? withMode(previous, { [field]: value }) : { ...previous, [field]: value },
        );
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

      // Asks the main half for the schemas.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke(LIST_CHANNEL, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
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

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form.schema || '';
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = 'Optional: unqualified names look here first (SET SCHEMA). Empty: PUBLIC, the default schema';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'HyperSQL (HSQLDB) Connection',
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
          h(
            Mui.TextField,
            {
              key: 'protocol',
              select: true,
              label: 'Mode',
              value: form.protocol === 'http' ? 'http' : 'hsql',
              onChange: set('protocol'),
              size: 'small',
              helperText: 'How the server is reached: its Server (HSQL protocol) or its WebServer (HTTP)',
            },
            ...MODES.map((mode) => h(Mui.MenuItem, { key: mode.value, value: mode.value }, mode.label)),
          ),
          ...SERVER_FIELDS.map(renderField),
          h(Mui.FormControlLabel, {
            key: 'tls',
            label: 'TLS (hsqls:// or https://; the server must have TLS on)',
            control: h(Mui.Checkbox, { checked: form.tls === true, onChange: set('tls'), size: 'small' }),
          }),
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'schema',
                    select: true,
                    label: 'Schema',
                    value: current,
                    onChange: set('schema'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  h(Mui.MenuItem, { key: '', value: '' }, '(PUBLIC, the default)'),
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'schema',
                  label: 'Schema',
                  value: current,
                  onChange: set('schema'),
                  size: 'small',
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-schemas',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !required,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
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
            "A HyperSQL server speaks only HyperSQL's own protocol, so Studio runs a small helper with HyperSQL's JDBC driver (both inside the extension) on your Java 11 or later. Queries are HyperSQL SQL: unquoted names fold to upper case, LIMIT works. Stop cancels the running statement on the server. There is no dbt adapter for HyperSQL, so this connection has no dbt profile.",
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
            accentColor: '#1F5E8C',
            Form: HsqldbForm,
            listDetails: (conn) =>
              `${schemeOf(conn)}://${conn.host}:${conn.port || DEFAULT_PORTS[schemeOf(conn)]}${conn.database ? `/${conn.database}` : ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, withMode, SERVER_FIELDS, ADVANCED_FIELDS, MODES },
    };
  },
);
