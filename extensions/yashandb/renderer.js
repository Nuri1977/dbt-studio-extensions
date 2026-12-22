// UI half of the YashanDB extension: the tile, form and icon of a YashanDB
// connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.yashandb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for YashanDB,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'yashandb',
      displayName: 'YashanDB',
      aliases: ['yashandb', 'yasdb', 'yashan'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
    };

    const DEFAULT_PORT = 1688;
    const DEFAULT_USER = 'SYS';
    const LIST_CHANNEL = 'yashandb:list-schemas';

    // A plain mark drawn for this extension (assets/logo.svg), not YashanDB's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+WWFzaGFuREIgKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iIzFGNkZCMiIvPjxwYXRoIGQ9Ik0yNCA5NiBMNTAgNTIgTDY0IDcyIEw4MCA0NCBMMTA0IDk2IFoiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4yNSIvPjx0ZXh0IHg9IjY0IiB5PSI4MCIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNDgiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPllTPC90ZXh0Pjwvc3ZnPgo=';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The YashanDB server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'Its port: 1688 by default' },
      { name: 'username', label: 'User', helperText: 'A YashanDB user, such as SYS or the owner of your tables' },
      { name: 'password', label: 'Password', type: 'password' },
    ];

    const ADVANCED_FIELDS = [
      {
        name: 'driverJar',
        label: 'JDBC driver jar',
        helperText:
          'Optional: the full path of another YashanDB JDBC driver (yashandb-jdbc-<version>.jar). Empty: the bundled driver 1.10.19',
      },
      {
        name: 'javaPath',
        label: 'Java executable',
        helperText: 'Optional: a java program or a JDK/JRE folder (Java 11 or later). Empty: JAVA_HOME, then java on PATH',
      },
      {
        name: 'queryTimeout',
        label: 'Query timeout (seconds)',
        helperText: 'Optional: a statement that runs longer is cancelled on the server. Empty or 0: none',
      },
      {
        name: 'properties',
        label: 'Connection properties',
        helperText: 'Optional: KEY=VALUE pairs separated by ;, given to the YashanDB JDBC driver, such as socketTimeout=0',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'yashandb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      username: DEFAULT_USER,
      password: '',
      schema: '',
      onlySchema: false,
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
        type: 'yashandb',
        host: String(form.host || '').trim(),
        port: Number(form.port) || DEFAULT_PORT,
        username: String(form.username || '').trim(),
        schema: String(form.schema || '').trim(),
        onlySchema: form.onlySchema === true && Boolean(String(form.schema || '').trim()),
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

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const YashanForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'yashandb' ? saved : {}),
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'YashanDB did not answer.' }),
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

      // Asks the main half for the schemas the user can see.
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

      const ready = Boolean(String(form.host || '').trim());
      const current = form.schema || '';
      const pickerChoices = choices.includes(current) || !current ? ['', ...choices] : ['', current, ...choices];
      const pickerHelp = 'Optional: the schema unqualified names mean, such as SALES (in YashanDB a schema is a user). Empty: the user\'s own schema. Another user\'s schema needs the ALTER SESSION privilege. "List schemas" reads them from the server';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'YashanDB Connection',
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
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item || '(none)', value: item }, item || "(the user's own)")),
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
                disabled: !ipc || listing || !ready,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'onlySchema',
            label: 'Show only this schema in the Data tree',
            disabled: !String(form.schema || '').trim(),
            control: h(Mui.Checkbox, { checked: form.onlySchema === true, onChange: set('onlySchema'), size: 'small' }),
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
            'YashanDB speaks its own protocol, so Studio runs a small helper (inside the extension) with the bundled YashanDB JDBC driver (1.10.19, Apache 2.0) on your Java 11 or later. Queries are Oracle-style SQL: unquoted names are upper case, and LIMIT n, ROWNUM and FETCH NEXT n ROWS all work. Stop cancels the running statement on the server. This connection has no dbt profile: there is no dbt adapter for YashanDB.',
          ),
          status && h(Mui.Alert, { key: 'status', severity: status.severity }, status.text),
          h(
            Mui.Button,
            {
              key: 'test',
              type: 'button',
              variant: 'contained',
              onClick: () => test(toSave()),
              disabled: isTesting || !ready,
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
            accentColor: '#1F6FB2',
            Form: YashanForm,
            listDetails: (conn) => `${conn.host}:${conn.port || DEFAULT_PORT}${conn.schema ? `/${conn.schema}` : ''}`,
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
