// UI half of the OpenObserve extension: the tile, form and icon of an
// OpenObserve connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.openobserve',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for
    // OpenObserve, so the connection has no dbt profile.
    const descriptor = {
      type: 'openobserve',
      displayName: 'OpenObserve',
      aliases: ['openobserve', 'o2', 'zincobserve'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    const DEFAULT_PORT = 5080;
    const DEFAULT_ORG = 'default';
    const DEFAULT_WINDOW = '24h';

    // A neutral mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPk9wZW5PYnNlcnZlPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjMEY3NjZFIi8+PHBhdGggZD0iTTQgMTEuNWgzLjJsMS42LTQgMi42IDggMi4xLTYgMS40IDJoNS4xIiBmaWxsPSJub25lIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48dGV4dCB4PSIxMiIgeT0iMjEuMiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNi41IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5PTzwvdGV4dD48L3N2Zz4=';

    // The time window every search covers, unless a statement names its own
    // in a comment (-- time_range: 7d). The values are those of main.js.
    const TIME_WINDOWS = [
      { value: '15m', label: 'Last 15 minutes' },
      { value: '1h', label: 'Last hour' },
      { value: '6h', label: 'Last 6 hours' },
      { value: '24h', label: 'Last 24 hours' },
      { value: '7d', label: 'Last 7 days' },
      { value: '30d', label: 'Last 30 days' },
      { value: '90d', label: 'Last 90 days' },
      { value: '365d', label: 'Last 365 days' },
      { value: 'all', label: 'All time' },
    ];
    const windowOf = (value) => (TIME_WINDOWS.some((option) => option.value === value) ? value : DEFAULT_WINDOW);

    const emptyConnection = (name) => ({
      type: 'openobserve',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      basePath: '',
      https: false,
      trustServerCertificate: false,
      organization: DEFAULT_ORG,
      username: '',
      password: '',
      timeWindow: DEFAULT_WINDOW,
      queryTimeout: '',
      timestampAsDate: true,
    });

    // What is saved: trimmed text, the port and timeout as numbers.
    const normalize = (form) => {
      const secure = Boolean(form.https);
      const timeout = Number(form.queryTimeout);
      return {
        ...form,
        type: 'openobserve',
        host: String(form.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        basePath: String(form.basePath || '').trim(),
        https: secure,
        trustServerCertificate: Boolean(secure && form.trustServerCertificate),
        organization: String(form.organization || '').trim() || DEFAULT_ORG,
        username: String(form.username || '').trim(),
        password: String(form.password || ''),
        timeWindow: windowOf(form.timeWindow),
        queryTimeout: Number.isInteger(timeout) && timeout > 0 ? timeout : '',
        timestampAsDate: form.timestampAsDate !== false,
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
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

    // Set by activate: how the form asks the main half for the organizations.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const OpenObserveForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'openobserve' ? saved : {}),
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
              : { severity: 'error', text: 'OpenObserve did not answer.' },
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
          if (field === 'https' && !checked) next.trustServerCertificate = false;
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

      // Asks the main half for the organizations the user can see.
      const listOrganizations = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('openobserve:list-organizations', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list organizations: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({
              severity: 'success',
              text: answer.items.length ? `Organizations: ${answer.items.join(', ')}` : 'The user sees no organization yet.',
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list organizations: ${(error && error.message) || error}` });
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

      const checkbox = (name, label, onChange, checked) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: checked === undefined ? Boolean(form[name]) : checked, onChange, size: 'small' }),
        });

      const reachable =
        Boolean(String(form.host || '').trim()) && Boolean(String(form.username || '').trim()) && Boolean(form.password);

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'OpenObserve Connection',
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
          renderField({ name: 'port', label: 'Port', helperText: '5080, the HTTP port' }),
          renderField({ name: 'basePath', label: 'Base path (optional)', helperText: 'Only when OpenObserve runs with ZO_BASE_URI or behind a proxy under a path' }),
          checkbox('https', 'Use HTTPS', toggle('https')),
          form.https && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          renderField({ name: 'organization', label: 'Organization', required: true, helperText: 'default, unless your streams are in another organization' }),
          renderField({ name: 'username', label: 'E-mail', required: true, helperText: 'A user, or a service account' }),
          renderField({ name: 'password', label: 'Password', type: 'password', required: true, helperText: "The user's password, or the service account's token" }),
          h(
            Mui.Button,
            {
              key: 'list-organizations',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listOrganizations,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List organizations',
          ),
          h(
            Mui.TextField,
            {
              key: 'timeWindow',
              select: true,
              label: 'Time window',
              value: windowOf(form.timeWindow),
              onChange: set('timeWindow'),
              size: 'small',
              helperText: 'Every search covers a time range: this one, unless a statement names its own (-- time_range: 7d)',
            },
            ...TIME_WINDOWS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          renderField({ name: 'queryTimeout', label: 'Query timeout in seconds (optional)', helperText: 'Ends a search on the server after this long; empty for the server default' }),
          checkbox('timestampAsDate', 'Show _timestamp as date and time (UTC)', toggle('timestampAsDate'), form.timestampAsDate !== false),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the OpenObserve HTTP API, with no driver to install. The SQL Editor runs OpenObserve SQL on logs, metrics and traces streams (FROM logs.app_logs) over the time window, or a request such as POST /my_stream/_json. There is no dbt adapter for OpenObserve, so the connection has no dbt profile.',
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
            accentColor: '#0F766E',
            Form: OpenObserveForm,
            listDetails: (conn) =>
              `${conn.https ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT}${conn.basePath || ''} · ${conn.organization || DEFAULT_ORG}`,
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
      internals: { storeLogin, emptyConnection, normalize, TIME_WINDOWS },
    };
  },
);
