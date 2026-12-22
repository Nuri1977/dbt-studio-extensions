// UI half of the InfluxDB extension: the tile, form and icon of an InfluxDB
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.influxdb',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for InfluxDB, so
    // the connection has no dbt profile.
    const descriptor = {
      type: 'influxdb',
      displayName: 'InfluxDB',
      aliases: ['influx', 'influxdb3', 'influxdb-cloud', 'influxdata'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'lower', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    const DEFAULT_URL = 'http://localhost:8181';

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkluZmx1eERCPC90aXRsZT48cmVjdCB3aWR0aD0iMjQiIGhlaWdodD0iMjQiIHJ4PSI1IiBmaWxsPSIjNkIzRkQ0Ii8+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRkZGRkZGIiBzdHJva2Utd2lkdGg9IjEuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBvcGFjaXR5PSIwLjU1Ij48cGF0aCBkPSJNNSA5bDMtMyAzIDIgMy00IDUgMyIvPjwvZz48dGV4dCB4PSIxMiIgeT0iMTkuNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iOSIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI0ZGRkZGRiI+SU48L3RleHQ+PC9zdmc+Cg==';

    const API_OPTIONS = [
      { value: 'v3', label: 'InfluxDB 3 Core / Enterprise (v3 API: SQL and InfluxQL)' },
      { value: 'v1', label: 'InfluxDB 1.x, 2.x or Cloud (v1 API: InfluxQL)' },
    ];
    const LANGUAGE_OPTIONS = [
      { value: 'sql', label: 'SQL' },
      { value: 'influxql', label: 'InfluxQL' },
    ];
    const apiOf = (value) => (API_OPTIONS.some((option) => option.value === value) ? value : 'v3');
    const languageOf = (value) => (LANGUAGE_OPTIONS.some((option) => option.value === value) ? value : 'sql');
    const isHttps = (url) => /^\s*https:\/\//i.test(String(url || ''));

    const emptyConnection = (name) => ({
      type: 'influxdb',
      name: name || '',
      url: DEFAULT_URL,
      apiVersion: 'v3',
      language: 'sql',
      token: '',
      username: '',
      database: '',
      trustServerCertificate: false,
    });

    // What is saved: trimmed text, and only the settings of the chosen API.
    const normalize = (form) => {
      const apiVersion = apiOf(form.apiVersion);
      const url = String(form.url || '').trim().replace(/\/+$/, '');
      return {
        ...form,
        type: 'influxdb',
        url,
        apiVersion,
        language: apiVersion === 'v1' ? 'influxql' : languageOf(form.language),
        token: String(form.token || '').trim(),
        username: apiVersion === 'v1' ? String(form.username || '').trim() : '',
        database: String(form.database || '').trim(),
        trustServerCertificate: Boolean(isHttps(url) && form.trustServerCertificate),
      };
    };

    // Puts the token (and a v1 user name) in Studio's keystore
    // (db-token-<name>, db-user-<name>), the way Studio's own forms do on
    // save. An empty value removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      await put(conn.token, secure.setDatabaseToken, secure.deleteDatabaseToken);
      await put(conn.apiVersion === 'v1' ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
    };

    // Set by activate: how the form asks the main half for databases.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const InfluxForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'influxdb' ? saved : {}),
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
          setStatus(ok === true ? { severity: 'success', text: 'Connected.' } : { severity: 'error', text: 'InfluxDB did not answer.' }),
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
        setForm((previous) => ({ ...previous, [field]: checked }));
      };

      const apiVersion = apiOf(form.apiVersion);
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
          setStatus({ severity: 'error', text: `Could not store the token: ${(error && error.message) || error}` });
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
          const answer = await ipc.invoke('influxdb:list-databases', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list databases: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
            if (!answer.items.length) setStatus({ severity: 'info', text: 'The server has no databases yet (writing data creates one).' });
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

      const select = (name, label, value, options, helperText) =>
        h(
          Mui.TextField,
          { key: name, select: true, label, value, onChange: set(name), size: 'small', helperText },
          ...options.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
        );

      const reachable = Boolean(String(form.url || '').trim());
      const current = form.database;
      const pickerChoices = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerHelp =
        apiVersion === 'v1' ? 'The database (InfluxDB 2.x and Cloud: the bucket, through its DBRP mapping)' : 'Every query runs in this database';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'InfluxDB Connection',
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
          renderField({
            name: 'url',
            label: 'URL',
            required: true,
            helperText: 'InfluxDB 3: http://localhost:8181. InfluxDB 1.x / 2.x: http://localhost:8086. Cloud: https://<region>.<provider>.cloud2.influxdata.com',
          }),
          select('apiVersion', 'API', apiVersion, API_OPTIONS),
          apiVersion === 'v3' &&
            select('language', 'Query language', languageOf(form.language), LANGUAGE_OPTIONS, 'A run whose first line is -- influxql or -- sql uses that language instead'),
          renderField({
            name: 'token',
            label: 'Token',
            type: 'password',
            helperText:
              apiVersion === 'v1'
                ? 'An API token (2.x, Cloud), or the password of the user below (1.x). Empty when authentication is off.'
                : 'A database or admin token (influxdb3 create token). Empty when the server runs without authorization.',
          }),
          apiVersion === 'v1' &&
            renderField({ name: 'username', label: 'User (InfluxDB 1.x)', helperText: 'Only for InfluxDB 1.x users; leave empty with a token' }),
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
                    required: true,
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
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5 },
              },
              listing ? 'Listing...' : 'List databases',
            ),
          ),
          isHttps(form.url) &&
            h(Mui.FormControlLabel, {
              key: 'trustServerCertificate',
              label: 'Skip TLS certificate verification (self-signed, not checked)',
              control: h(Mui.Checkbox, {
                checked: Boolean(form.trustServerCertificate),
                onChange: toggle('trustServerCertificate'),
                size: 'small',
              }),
            }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the InfluxDB HTTP API, with no driver to install, to browse and query: SQL and InfluxQL on InfluxDB 3, InfluxQL through the v1 API. There is no dbt adapter for InfluxDB, so this connection has no dbt profile.',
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
            accentColor: '#6B3FD4',
            Form: InfluxForm,
            listDetails: (conn) => `${conn.url || DEFAULT_URL}${conn.database ? ` · ${conn.database}` : ''}`,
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
      internals: { storeLogin, emptyConnection, normalize, API_OPTIONS, LANGUAGE_OPTIONS },
    };
  },
);
