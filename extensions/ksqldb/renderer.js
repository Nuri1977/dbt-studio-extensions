// UI half of the ksqlDB extension: the tile, form and icon of a ksqlDB
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.ksqldb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for ksqlDB, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'ksqldb',
      displayName: 'ksqlDB',
      aliases: ['ksql', 'kafka-sql'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 8088;
    const DEFAULT_PUSH_ROWS = 100;
    const DEFAULT_PUSH_SECONDS = 10;

    // A neutral mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPmtzcWxEQjwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzJGNkI1RSIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PHBhdGggZD0iTTQgNS41aDE2Ii8+PHBhdGggZD0iTTQgOC41aDEwIi8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOC41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI3IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5rU1FMPC90ZXh0Pjwvc3ZnPgo=';

    const OFFSET_OPTIONS = [
      { value: 'earliest', label: 'The earliest record of the topic (see what is there)' },
      { value: 'latest', label: 'New records only' },
    ];
    const offsetOf = (value) => (OFFSET_OPTIONS.some((option) => option.value === value) ? value : 'earliest');

    const emptyConnection = (name) => ({
      type: 'ksqldb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      username: '',
      password: '',
      offsetReset: 'earliest',
      pushRowLimit: DEFAULT_PUSH_ROWS,
      pushSeconds: DEFAULT_PUSH_SECONDS,
    });

    const positive = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };

    // What is saved: trimmed text and the numbers as numbers.
    const normalize = (form) => {
      const ssl = Boolean(form.ssl);
      return {
        ...form,
        type: 'ksqldb',
        host: String(form.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        username: String(form.username || '').trim(),
        password: form.password == null ? '' : String(form.password),
        offsetReset: offsetOf(form.offsetReset),
        pushRowLimit: Math.floor(positive(form.pushRowLimit, DEFAULT_PUSH_ROWS)),
        pushSeconds: positive(form.pushSeconds, DEFAULT_PUSH_SECONDS),
      };
    };

    // Puts the user name and password in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value removes an old one.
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

    // Set by activate: how the form asks the main half about the server.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const KsqldbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'ksqldb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [checking, setChecking] = React.useState(false);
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'ksqlDB did not give its version.' }),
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
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          return next;
        });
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

      // Asks the main half for the server's version and what it holds.
      const checkServer = async () => {
        if (!ipc) return;
        setChecking(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('ksqldb:server-info', toSave());
          if (!answer || !answer.ok) setStatus({ severity: 'error', text: `Could not read the server: ${(answer && answer.error) || 'no answer'}` });
          else setStatus({ severity: 'info', text: answer.items.join(' · ') });
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not read the server: ${(error && error.message) || error}` });
        } finally {
          setChecking(false);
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
          sx: spec.sx,
        });

      const checkbox = (name, label, onChange) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange, size: 'small' }),
        });

      const reachable = Boolean(String(form.host || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'ksqlDB Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'The ksqlDB server, without http://. Docker: localhost' }),
          renderField({ name: 'port', label: 'Port', helperText: "ksqlDB's REST API port (listeners), 8088 by default" }),
          checkbox('ssl', 'Use HTTPS (the server listens on https://)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          renderField({ name: 'username', label: 'User (optional)', helperText: 'For a server with HTTP Basic authentication, or an API key' }),
          renderField({ name: 'password', label: 'Password (optional)', type: 'password', helperText: 'The password or API secret' }),
          h(
            Mui.TextField,
            {
              key: 'offsetReset',
              select: true,
              label: 'Push queries start from',
              value: offsetOf(form.offsetReset),
              onChange: set('offsetReset'),
              size: 'small',
              helperText: "auto.offset.reset for push queries; SET 'auto.offset.reset'='latest'; in a run changes it there",
            },
            ...OFFSET_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Box,
            { key: 'push-row', sx: { display: 'flex', gap: 1 } },
            renderField({
              name: 'pushRowLimit',
              label: 'Push query rows',
              type: 'number',
              helperText: 'A push query (EMIT CHANGES) stops after this many rows',
              sx: { flex: 1 },
            }),
            renderField({
              name: 'pushSeconds',
              label: 'Push query seconds',
              type: 'number',
              helperText: '... or after this many seconds',
              sx: { flex: 1 },
            }),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects over ksqlDB's REST API, with no driver to install, to browse streams, tables and topics and to query them with ksqlDB SQL. There is no dbt adapter for ksqlDB, so this connection has no dbt profile.",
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
                disabled: isTesting || !reachable,
              },
              isTesting ? 'Testing...' : 'Test Connection',
            ),
            h(
              Mui.Button,
              {
                key: 'check-server',
                type: 'button',
                variant: 'outlined',
                onClick: checkServer,
                disabled: !ipc || checking || !reachable,
              },
              checking ? 'Checking...' : 'Check server',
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
            accentColor: '#2F6B5E',
            Form: KsqldbForm,
            listDetails: (conn) => `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT}`,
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
      internals: { storeLogin, emptyConnection, normalize, OFFSET_OPTIONS },
    };
  },
);
