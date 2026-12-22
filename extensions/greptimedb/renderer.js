// UI half of the GreptimeDB extension: the tile, form and icon of a
// GreptimeDB connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.greptimedb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. dbt-mysql cannot build models on
    // GreptimeDB, so the connection has no dbt profile.
    const descriptor = {
      type: 'greptimedb',
      displayName: 'GreptimeDB',
      aliases: ['greptime', 'greptimecloud', 'greptime-cloud'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // A neutral time-series mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkdyZXB0aW1lREI8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiMwRTdDNjYiLz48cG9seWxpbmUgcG9pbnRzPSI0LDEwIDgsNi41IDExLDguNSAxNSw0LjUgMjAsNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBvcGFjaXR5PSIwLjYiLz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNyIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+R1Q8L3RleHQ+PC9zdmc+Cg==';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'GreptimeCloud: the host of your service. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'The MySQL port: 4002 by default (4000 is HTTP, 4003 PostgreSQL)' },
      { name: 'username', label: 'User', helperText: 'Empty when the server has no user provider (the default in Docker)' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'The user’s password' },
    ];

    // Shown under the form: GreptimeDB's own SQL, to copy into the editor.
    const TIME_SERIES_HELP = [
      'Every table has a TIME INDEX column; its PRIMARY KEY columns are tags. The Data tree marks both.',
      "Range query: SELECT ts, host, avg(cpu_user) RANGE '10m' FROM cpu_metrics ALIGN '5m' BY (host) ORDER BY host, ts",
      "Buckets: SELECT date_bin('5 minutes'::INTERVAL, ts) AS bucket, max(cpu_user) FROM cpu_metrics GROUP BY bucket",
      "PromQL: TQL EVAL (now() - '1 hour'::INTERVAL, now(), '1m') avg by (host) (cpu_metrics{__field__=\"cpu_user\"})",
    ];

    const emptyConnection = (name) => ({
      type: 'greptimedb',
      host: 'localhost',
      port: 4002,
      username: '',
      password: '',
      database: 'public',
      ssl: false,
      trustServerCertificate: false,
      name: name || '',
    });

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save. An empty
    // value is removed. No dbt or Rosetta fields: there is no profile.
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

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'greptimedb',
      host: String(form.host || '').trim(),
      port: Number(form.port) || 4002,
      username: String(form.username || '').trim(),
      database: String(form.database || '').trim() || 'public',
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
    });

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const GreptimeDBForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'greptimedb' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [choices, setChoices] = React.useState([]);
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
          setStatus(
            ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'GreptimeDB did not answer.' },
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

      // Asks the main half for the databases.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('greptimedb:list-databases', toSave());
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

      const required = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form.database;
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp = 'Queries run here (public by default); the Data tree shows every database';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'GreptimeDB Connection',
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
                    value: current || '',
                    onChange: set('database'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                  },
                  ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
                )
              : h(Mui.TextField, {
                  key: 'database',
                  label: 'Database',
                  value: current || '',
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
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'ssl',
            label: 'Use TLS (GreptimeCloud needs it)',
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
            'Studio connects over the MySQL protocol (the driver is inside the extension). There is no dbt profile: the dbt-mysql adapter connects to GreptimeDB but cannot build models on it.',
          ),
          h(
            Mui.Alert,
            { key: 'time-series-help', severity: 'info', icon: false },
            ...TIME_SERIES_HELP.map((line) => h(Mui.Typography, { key: line, variant: 'body2', sx: { fontFamily: line.includes('TQL') || line.includes('SELECT') ? 'monospace' : undefined } }, line)),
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
            accentColor: '#0E7C66',
            Form: GreptimeDBForm,
            listDetails: (conn) => `${conn.host}:${conn.port || 4002}/${conn.database || 'public'}`,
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
      internals: { storeLogin, emptyConnection, normalize, TIME_SERIES_HELP },
    };
  },
);
