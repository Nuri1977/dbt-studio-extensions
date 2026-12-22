// UI half of the Apache IoTDB extension: the tile, form and icon of an IoTDB
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.iotdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for IoTDB, so
    // the connection has no dbt profile. The tree model writes node names
    // in `backticks`, the table model names in "double" quotes.
    const TREE_RULES = { quote: 'backtick', folding: 'none', limit: 'limit' };
    const TABLE_RULES = { quote: 'double', folding: 'lower', limit: 'limit' };
    const descriptor = {
      type: 'iotdb',
      displayName: 'Apache IoTDB',
      aliases: ['iotdb', 'apache-iotdb', 'timecho'],
      capabilities: { dbt: false },
      sql: { rules: TREE_RULES, rulesFor: (conn) => (conn && conn.model === 'table' ? TABLE_RULES : TREE_RULES) },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 18080;

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkFwYWNoZSBJb1REQjwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iIzFFNkZCOCIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PHBhdGggZD0iTTQgOGwzLTIgMyAzIDMtNCAzIDIgNC0yIi8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI4LjUiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNGRkZGRkYiPklvVDwvdGV4dD48L3N2Zz4K';

    const MODEL_OPTIONS = [
      { value: 'tree', label: 'Tree model: root.<database>.<device>.<measurement> (REST API v2, every IoTDB)' },
      { value: 'table', label: 'Table model: databases, tables, columns (IoTDB 2.x)' },
    ];
    const modelOf = (value) => (MODEL_OPTIONS.some((option) => option.value === value) ? value : 'tree');

    const emptyConnection = (name) => ({
      type: 'iotdb',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      username: 'root',
      password: '',
      model: 'tree',
      database: '',
    });

    // What is saved: trimmed text and the port as a number.
    const normalize = (form) => {
      const ssl = Boolean(form.ssl);
      return {
        ...form,
        type: 'iotdb',
        host: String(form.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        username: String(form.username || '').trim(),
        password: form.password == null ? '' : String(form.password),
        model: modelOf(form.model),
        database: String(form.database || '').trim(),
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

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const IotdbForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'iotdb' ? saved : {}),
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'IoTDB did not answer SHOW VERSION.' }),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: value };
          // Databases of the other model do not carry over.
          if (field === 'model' && value !== previous.model) next.database = '';
          return next;
        });
        if (field === 'model') setChoices([]);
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

      const model = modelOf(form.model);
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

      // Asks the main half for the databases of the chosen model.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('iotdb:list-databases', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
            if (!answer.items.length) setStatus({ severity: 'info', text: `The server has no ${model} model databases yet.` });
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

      const checkbox = (name, label, onChange) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange, size: 'small' }),
        });

      const reachable = Boolean(String(form.host || '').trim());
      const current = form.database || '';
      const pickerChoices = !current || choices.includes(current) ? choices : [current, ...choices];
      const databaseHelp =
        model === 'table'
          ? 'Optional: the database statements run in (as USE would set it). The Data tree shows every database.'
          : 'Optional: a database such as root.demo, to show only it in the Data tree. Empty: every database.';
      const databaseField = pickerChoices.length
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
              helperText: databaseHelp,
            },
            h(Mui.MenuItem, { key: '(none)', value: '' }, model === 'table' ? '(none)' : '(every database)'),
            ...pickerChoices.map((item) => h(Mui.MenuItem, { key: item, value: item }, item)),
          )
        : h(Mui.TextField, {
            key: 'database',
            label: 'Database',
            value: current,
            onChange: set('database'),
            size: 'small',
            sx: { flex: 1 },
            helperText: databaseHelp,
          });

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Apache IoTDB Connection',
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
          renderField({
            name: 'port',
            label: 'REST port',
            helperText: "The REST service's port, 18080 by default (not the 6667 session port). It needs enable_rest_service=true.",
          }),
          checkbox('ssl', 'Use HTTPS (the REST service runs with enable_https=true)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          renderField({ name: 'username', label: 'User', helperText: 'root on a new server' }),
          renderField({ name: 'password', label: 'Password', type: 'password', helperText: 'root on a new server; change it on a shared server' }),
          h(
            Mui.TextField,
            { key: 'model', select: true, label: 'Data model', value: model, onChange: set('model'), size: 'small' },
            ...MODEL_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Box,
            { key: 'database-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            databaseField,
            h(
              Mui.Button,
              {
                key: 'list-databases',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects over IoTDB's REST service, with no driver to install, to browse and query with IoTDB SQL: the tree model (devices and timeseries) or the table model of IoTDB 2.x. There is no dbt adapter for IoTDB, so this connection has no dbt profile.",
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
            accentColor: '#1E6FB8',
            Form: IotdbForm,
            listDetails: (conn) =>
              `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT} · ${modelOf(conn.model)}${conn.database ? ` · ${conn.database}` : ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, MODEL_OPTIONS },
    };
  },
);
