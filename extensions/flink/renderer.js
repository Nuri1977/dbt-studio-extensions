// UI half of the Apache Flink extension: the tile, form and icon of a Flink
// SQL Gateway connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.flink',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'flink',
      displayName: 'Apache Flink',
      aliases: ['apache-flink', 'flink-sql', 'flink-sql-gateway'],
      capabilities: { dbt: true },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'mysql',
    };

    // A neutral tile drawn for this extension (assets/logo.svg), not
    // Apache Flink's logo.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBGbGluazwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iI0I4MzM2QSIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PHBhdGggZD0iTTQgNi41YzIuNS0yIDUtMiA4IDBzNS41IDIgOCAwIi8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI5IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5GTDwvdGV4dD48L3N2Zz4K';

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The Flink SQL Gateway host. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: 'The SQL Gateway REST port: 8083 (not the web UI port 8081)' },
      { name: 'username', label: 'User (optional)', helperText: 'The gateway has no login; only for a proxy in front of it that asks for one' },
      { name: 'password', label: 'Password (optional)', type: 'password', helperText: 'Sent with the user name as Basic auth' },
    ];

    const DEFAULT_INIT_SQL = '';

    const emptyConnection = (name) => ({
      type: 'flink',
      host: 'localhost',
      port: 8083,
      username: '',
      password: '',
      catalog: 'default_catalog',
      database: 'default_database',
      mode: 'batch',
      maxRows: 1000,
      streamSeconds: 30,
      initSql: DEFAULT_INIT_SQL,
      ssl: false,
      trustServerCertificate: false,
      name: name || '',
    });

    // Puts an optional login where Studio keeps secrets (its keystore), the
    // way Studio's own forms do on save. An empty value is removed. dbt does
    // not use it: dbt-flink-adapter has no login.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text) await set(text, name);
        else if (remove) await remove(name);
      };
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(conn.password, secure.setDatabasePassword, secure.deleteDatabasePassword);
    };

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'flink',
      host: String(form.host || '').trim(),
      port: Number(form.port) || (form.ssl ? 443 : 8083),
      username: String(form.username || '').trim(),
      catalog: String(form.catalog || '').trim() || 'default_catalog',
      database: String(form.database || '').trim() || 'default_database',
      mode: form.mode === 'streaming' ? 'streaming' : 'batch',
      maxRows: Math.max(1, Math.floor(Number(form.maxRows) || 1000)),
      streamSeconds: Number(form.streamSeconds) > 0 ? Number(form.streamSeconds) : 30,
      initSql: String(form.initSql || ''),
      ssl: Boolean(form.ssl),
      trustServerCertificate: Boolean(form.ssl && form.trustServerCertificate),
    });

    // Set by activate: how the form asks the main half for catalogs and
    // databases.
    let ipc = null;

    // A text field, or a picker once its list has been fetched.
    const picker = ({ key, label, value, onChange, choices, helperText, onList, listing, disabled }) => {
      const options = choices.includes(value) || !value ? choices : [value, ...choices];
      return h(
        Mui.Box,
        { key: `${key}-row`, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
        options.length
          ? h(
              Mui.TextField,
              { key, select: true, label, value: value || '', onChange, size: 'small', sx: { flex: 1 }, helperText },
              ...options.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
            )
          : h(Mui.TextField, { key, label, value: value || '', onChange, size: 'small', sx: { flex: 1 }, helperText }),
        h(
          Mui.Button,
          { key: `list-${key}`, type: 'button', size: 'small', variant: 'outlined', onClick: onList, disabled, sx: { mt: 0.5 } },
          listing ? 'Listing...' : `List ${label.toLowerCase()}s`,
        ),
      );
    };

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const FlinkForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'flink' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [catalogs, setCatalogs] = React.useState([]);
      const [databases, setDatabases] = React.useState([]);
      const [listing, setListing] = React.useState('');
      const [isStoring, setIsStoring] = React.useState(false);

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
              ? { severity: 'success', text: 'Connected: a session opened and SELECT 1 ran.' }
              : { severity: 'error', text: 'The Flink SQL Gateway did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: value };
          // Another catalog has other databases.
          if (field === 'catalog' && value !== previous.catalog) setDatabases([]);
          return next;
        });
      };
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl' && !checked) next.trustServerCertificate = false;
          if (field === 'ssl' && checked && (!previous.port || Number(previous.port) === 8083)) next.port = 443;
          if (field === 'ssl' && !checked && Number(previous.port) === 443) next.port = 8083;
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

      const list = async (what) => {
        if (!ipc) return;
        setListing(what);
        setStatus(null);
        try {
          const answer =
            what === 'catalog'
              ? await ipc.invoke('flink:list-catalogs', toSave())
              : await ipc.invoke('flink:list-databases', toSave(), String(form.catalog || '').trim());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list ${what}s: ${(answer && answer.error) || 'no answer'}` });
          } else if (what === 'catalog') {
            setCatalogs(answer.items);
          } else {
            setDatabases(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list ${what}s: ${(error && error.message) || error}` });
        } finally {
          setListing('');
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

      const ready = String(form.host || '').trim().length > 0;
      const streaming = form.mode === 'streaming';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache Flink Connection',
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
          h(Mui.FormControlLabel, {
            key: 'ssl',
            label: 'Use HTTPS (a gateway behind a TLS proxy)',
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
          picker({
            key: 'catalog',
            label: 'Catalog',
            value: form.catalog,
            onChange: set('catalog'),
            choices: catalogs,
            helperText: 'dbt\'s database. default_catalog is in memory, one per session',
            onList: () => list('catalog'),
            listing: listing === 'catalog',
            disabled: !ipc || Boolean(listing) || !ready,
          }),
          picker({
            key: 'database',
            label: 'Database',
            value: form.database,
            onChange: set('database'),
            choices: databases,
            helperText: 'dbt\'s schema; the session runs USE <catalog>.<database>',
            onList: () => list('database'),
            listing: listing === 'database',
            disabled: !ipc || Boolean(listing) || !ready,
          }),
          h(
            Mui.TextField,
            {
              key: 'mode',
              select: true,
              label: 'Execution mode',
              value: streaming ? 'streaming' : 'batch',
              onChange: set('mode'),
              size: 'small',
              helperText: streaming
                ? 'A query on an unbounded source is read up to the row or time limit, then its job is cancelled'
                : 'Queries run as bounded batch jobs and finish (INSERT waits for its job)',
            },
            h(Mui.MenuItem, { key: 'batch', value: 'batch' }, 'Batch'),
            h(Mui.MenuItem, { key: 'streaming', value: 'streaming' }, 'Streaming'),
          ),
          h(Mui.TextField, {
            key: 'maxRows',
            label: 'Row limit',
            value: form.maxRows == null ? '' : form.maxRows,
            onChange: set('maxRows'),
            size: 'small',
            type: 'number',
            helperText: 'The most rows a result shows; the job is cancelled after that',
          }),
          streaming &&
            h(Mui.TextField, {
              key: 'streamSeconds',
              label: 'Streaming time limit (seconds)',
              value: form.streamSeconds == null ? '' : form.streamSeconds,
              onChange: set('streamSeconds'),
              size: 'small',
              type: 'number',
              helperText: 'How long a streaming query is read before its job is cancelled',
            }),
          h(Mui.TextField, {
            key: 'initSql',
            label: 'Session init SQL',
            value: form.initSql || '',
            onChange: set('initSql'),
            size: 'small',
            multiline: true,
            // Studio's theme pins every input to 48px high, so a multiline
            // box drew its text over the fields around it. Fixed rows plus
            // height: auto on the input root (as Studio's own JSON box does).
            rows: 8,
            inputProps: { style: { fontFamily: 'monospace', fontSize: 13, overflow: 'auto' } },
            placeholder: "CREATE DATABASE IF NOT EXISTS demo;\nCREATE TABLE IF NOT EXISTS demo.flights (...) WITH ('connector' = 'filesystem', ...);",
            helperText:
              'Run on every new session, before USE: CREATE CATALOG / DATABASE / TABLE statements, SET options. ' +
              'Flink\'s default catalog lives in memory, per session, so tables that should always be there go here.',
            InputProps: { sx: { fontFamily: 'monospace', fontSize: 13, height: 'auto', alignItems: 'flex-start' } },
          }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own, through the Flink SQL Gateway REST API (Flink 1.17 or newer). ' +
              'dbt also needs dbt-flink-adapter, which runs on dbt-core 1.3 and Python 3.10 or older.',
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
            accentColor: '#B8336A',
            Form: FlinkForm,
            listDetails: (conn) =>
              `${conn.host}:${conn.port || (conn.ssl ? 443 : 8083)}/${conn.catalog || 'default_catalog'}.${conn.database || 'default_database'} (${conn.mode === 'streaming' ? 'streaming' : 'batch'})`,
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize },
    };
  },
);
