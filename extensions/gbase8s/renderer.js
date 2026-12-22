// UI half of the GBase 8s extension: the tile, form and icon of a GBase 8s
// connection (SQLI listener). A plain script in AMD shape, written without
// a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.gbase8s',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for GBase 8s,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'gbase8s',
      displayName: 'GBase 8s',
      aliases: ['gbase8s', 'gbase-8s', 'gbase', 'gbasedbt'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
    };

    const DEFAULT_PORT = 9088;
    const DEFAULT_USER = 'gbasedbt';
    const DEFAULT_SQL_MODE = 'gbase';
    const LIST_CHANNEL = 'gbase8s:list-databases';
    // The session's SQL mode (SQLMODE): the server's own SQL, or the oracle
    // or mysql dialect.
    const SQL_MODES = [
      { value: 'gbase', label: 'GBase (Informix-style SQL)' },
      { value: 'oracle', label: 'Oracle compatible' },
      { value: 'mysql', label: 'MySQL compatible' },
    ];

    // A plain mark drawn for this extension (assets/logo.svg), not the
    // vendor's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+R0Jhc2UgOHMgKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iI0IzMjYxRSIvPjxlbGxpcHNlIGN4PSI2NCIgY3k9IjM0IiByeD0iMzQiIHJ5PSIxMCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utb3BhY2l0eT0iMC4zIiBzdHJva2Utd2lkdGg9IjYiLz48cGF0aCBkPSJNMzAgMzQgVjk0IEMzMCAxMDAgNDYgMTA0IDY0IDEwNCBDODIgMTA0IDk4IDEwMCA5OCA5NCBWMzQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLW9wYWNpdHk9IjAuMyIgc3Ryb2tlLXdpZHRoPSI2Ii8+PHRleHQgeD0iNjQiIHk9Ijg0IiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI0MCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+OHM8L3RleHQ+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The GBase 8s server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'Its SQLI listener (onsoctcp in sqlhosts): 9088 by default' },
      {
        name: 'server',
        label: 'Server name',
        helperText: 'Optional: the GBASEDBTSERVER (DBSERVERNAME) of that listener, such as gbase01. Empty: any',
      },
      { name: 'username', label: 'User', helperText: 'An operating system user of the server (such as gbasedbt), or an internal user' },
      { name: 'password', label: 'Password', type: 'password' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'driverJar',
        label: 'JDBC driver jar',
        required: true,
        helperText:
          'Required: the full path of the GBase 8s JDBC driver you downloaded, jdbc-<version>.jar from Maven Central (repo1.maven.org/maven2/com/gbasedbt/jdbc/, such as 3.6.5.218_nobson). Not included because of its licence',
      },
      {
        name: 'javaPath',
        label: 'Java executable',
        helperText: 'Optional: a java program or a JDK/JRE folder (Java 11 or later). Empty: JAVA_HOME, then java on PATH',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: a statement that runs longer is ended (the connection is closed, so the server ends it). Empty or 0: none',
      },
      {
        name: 'properties',
        label: 'Connection properties',
        helperText: 'Optional: KEY=VALUE pairs separated by ;, added to the JDBC URL, such as DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'gbase8s',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      database: 'demo',
      server: '',
      username: DEFAULT_USER,
      password: '',
      sqlMode: DEFAULT_SQL_MODE,
      delimident: true,
      driverJar: '',
      javaPath: '',
      queryTimeout: '',
      properties: '',
    });

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => {
      const seconds = Number(form.queryTimeout);
      return {
        ...form,
        type: 'gbase8s',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        database: String(form.database || '').trim(),
        server: String(form.server || '').trim(),
        username: String(form.username || '').trim(),
        sqlMode: SQL_MODES.some((mode) => mode.value === form.sqlMode) ? form.sqlMode : DEFAULT_SQL_MODE,
        delimident: form.delimident !== false,
        driverJar: String(form.driverJar || '').trim(),
        javaPath: String(form.javaPath || '').trim(),
        queryTimeout: Number.isInteger(seconds) && seconds > 0 ? seconds : '',
        properties: String(form.properties || '').trim(),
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
    const GBase8sForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'gbase8s' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      // Open while the driver jar is not set yet: it is required.
      const [showAdvanced, setShowAdvanced] = React.useState(() => !String((saved && saved.driverJar) || '').trim());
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'GBase 8s did not answer.' }),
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

      // Asks the main half for the server's databases.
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

      const ready = String(form.host || '').trim() && String(form.driverJar || '').trim();
      const current = form.database || '';
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = 'Required: the database to open, such as demo. "List databases" reads them from the server';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'GBase 8s Connection',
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
                    required: true,
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'database',
                  label: 'Database',
                  value: current,
                  onChange: set('database'),
                  size: 'small',
                  required: true,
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
                disabled: !ipc || listing || !ready,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          h(
            Mui.TextField,
            {
              key: 'sqlMode',
              select: true,
              label: 'SQL mode',
              value: form.sqlMode || DEFAULT_SQL_MODE,
              onChange: set('sqlMode'),
              size: 'small',
              helperText: 'The session\'s SQLMODE: GBase for the server\'s own (Informix-style) SQL, or the Oracle or MySQL dialect',
            },
            ...SQL_MODES.map((mode) => h(Mui.MenuItem, { key: mode.value, value: mode.value }, mode.label)),
          ),
          h(Mui.FormControlLabel, {
            key: 'delimident',
            label: 'Double quotes name tables and columns (DELIMIDENT=y)',
            control: h(Mui.Checkbox, { checked: form.delimident !== false, onChange: set('delimident'), size: 'small' }),
          }),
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
            'GBase 8s grew out of IBM Informix and speaks its protocol (SQLI), so Studio runs a small helper (inside the extension) with the GBase 8s JDBC driver on your Java 11 or later. Download the driver yourself (com.gbasedbt:jdbc on Maven Central) and set "JDBC driver jar" under Advanced settings: its licence does not let the extension include it. Queries are GBase 8s SQL in the chosen SQL mode: in the GBase mode SELECT FIRST n, TOP n or LIMIT n. Stop ends the running statement on the server (the helper closes its connection). There is no dbt adapter for GBase 8s, so this connection has no dbt profile.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !ready || !String(form.database || '').trim(),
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
            accentColor: '#B3261E',
            Form: GBase8sForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.database || ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, SERVER_FIELDS, ADVANCED_FIELDS, SQL_MODES },
    };
  },
);
