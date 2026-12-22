// UI half of the Parseable extension: the tile, form and icon of a
// Parseable connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.parseable',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Parseable,
    // so the connection has no dbt profile.
    const descriptor = {
      type: 'parseable',
      displayName: 'Parseable',
      aliases: ['parseable-logs'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 8000;
    const DEFAULT_TIME_RANGE = '7d';

    // The time windows a query runs in, unless a `-- range:` line says
    // otherwise. The same values as TIME_RANGES in main.js.
    const TIME_RANGE_OPTIONS = [
      { value: '15m', label: 'Last 15 minutes' },
      { value: '1h', label: 'Last hour' },
      { value: '6h', label: 'Last 6 hours' },
      { value: '24h', label: 'Last 24 hours' },
      { value: '7d', label: 'Last 7 days' },
      { value: '30d', label: 'Last 30 days' },
      { value: '90d', label: 'Last 90 days' },
      { value: '365d', label: 'Last 365 days' },
      { value: 'all', label: 'All events (since 1970)' },
    ];

    // A log search mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlBhcnNlYWJsZTwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzRGNDZFNSIvPjxwYXRoIGQ9Ik01IDUuNWg5TTUgOC41aDEyTTUgMTEuNWg3IiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS40IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48Y2lyY2xlIGN4PSIxNi41IiBjeT0iMTEuNSIgcj0iMi4yIiBmaWxsPSJub25lIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS4zIi8+PHBhdGggZD0iTTE4LjEgMTMuMWwxLjYgMS42IiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS4zIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48dGV4dCB4PSIxMiIgeT0iMjEiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGZvbnQtZmFtaWx5PSJBcmlhbCwgSGVsdmV0aWNhLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjciIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPlBCPC90ZXh0Pjwvc3ZnPgo=';

    const timeRangeOf = (value) => (TIME_RANGE_OPTIONS.some((option) => option.value === value) ? value : DEFAULT_TIME_RANGE);

    const emptyConnection = (name) => ({
      type: 'parseable',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      basePath: '',
      ssl: false,
      trustServerCertificate: false,
      username: '',
      password: '',
      timeRange: DEFAULT_TIME_RANGE,
    });

    // What is saved: trimmed text, the port as a number, a known window.
    const normalize = (form) => {
      const ssl = Boolean(form.ssl);
      return {
        ...form,
        type: 'parseable',
        host: String(form.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        basePath: String(form.basePath || '').trim(),
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        username: String(form.username || '').trim(),
        password: String(form.password || ''),
        timeRange: timeRangeOf(form.timeRange),
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>), the way Studio's own forms do on save.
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

    // Set by activate: how the form asks the main half for the log streams.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ParseableForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'parseable' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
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
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Parseable did not answer.' },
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

      // Asks the main half for the log streams.
      const listStreams = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('parseable:list-streams', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list log streams: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({
              severity: 'success',
              text: answer.items.length ? `Log streams: ${answer.items.join(', ')}` : 'The server has no log streams yet.',
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list log streams: ${(error && error.message) || error}` });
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

      const checkbox = (name, label, onChange) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange, size: 'small' }),
        });

      const reachable = Boolean(String(form.host || '').trim()) && Boolean(String(form.username || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Parseable Connection',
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
          renderField({ name: 'host', label: 'Host', required: true, helperText: 'Without http://. Docker: localhost' }),
          renderField({ name: 'port', label: 'Port', helperText: '8000' }),
          renderField({ name: 'basePath', label: 'Base path (optional)', helperText: 'Only when a proxy serves Parseable under a path' }),
          checkbox('ssl', 'Use HTTPS', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          renderField({ name: 'username', label: 'User', required: true, helperText: 'A Parseable user (P_USERNAME for the admin)' }),
          renderField({ name: 'password', label: 'Password', type: 'password', required: true }),
          h(
            Mui.TextField,
            {
              key: 'timeRange',
              select: true,
              label: 'Time window',
              value: timeRangeOf(form.timeRange),
              onChange: set('timeRange'),
              size: 'small',
              helperText: 'Parseable answers a query only for events in a time range. A line such as -- range: 30d (or all, or 2026-12-01 to 2026-12-08) changes it for one run.',
            },
            ...TIME_RANGE_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Button,
            {
              key: 'list-streams',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listStreams,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List log streams',
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the Parseable HTTP API, with no driver to install. Log streams are the tables (schema public), and every query runs in the time window above. There is no dbt adapter for Parseable, so the connection has no dbt profile.',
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
            accentColor: '#4F46E5',
            Form: ParseableForm,
            listDetails: (conn) =>
              `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT}${conn.basePath || ''} (${timeRangeOf(conn.timeRange)})`,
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
      internals: { storeLogin, emptyConnection, normalize, TIME_RANGE_OPTIONS },
    };
  },
);
