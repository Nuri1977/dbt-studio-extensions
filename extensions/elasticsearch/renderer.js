// UI half of the Elasticsearch extension: the tile, form and icon of an
// Elasticsearch connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.elasticsearch',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no maintained dbt adapter for
    // Elasticsearch, so the connection has no dbt profile.
    const descriptor = {
      type: 'elasticsearch',
      displayName: 'Elasticsearch',
      aliases: ['elastic', 'es', 'elastic-cloud'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const DEFAULT_PORT = 9200;

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkVsYXN0aWNzZWFyY2g8L3RpdGxlPjxyZWN0IHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgcng9IjUiIGZpbGw9IiMwMDgzOEYiLz48ZyBmaWxsPSJub25lIiBzdHJva2U9IiNGRkZGRkYiIHN0cm9rZS13aWR0aD0iMS40IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNTUiPjxlbGxpcHNlIGN4PSIxMiIgY3k9IjUiIHJ4PSI2IiByeT0iMiIvPjxwYXRoIGQ9Ik02IDV2My41YzAgMS4xIDIuNyAyIDYgMnM2LS45IDYtMlY1Ii8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI5IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5FUzwvdGV4dD48L3N2Zz4K';

    const AUTH_OPTIONS = [
      { value: 'none', label: 'No sign-in (security switched off)', fields: [] },
      {
        value: 'basic',
        label: 'User name and password',
        fields: [
          { name: 'username', label: 'User', required: true, helperText: 'For example elastic, or a user with read access' },
          { name: 'password', label: 'Password', type: 'password', required: true },
        ],
      },
      {
        value: 'apikey',
        label: 'API key',
        fields: [
          {
            name: 'apiKey',
            label: 'API key',
            type: 'password',
            required: true,
            helperText: 'The encoded key (as Kibana shows it), or id:api_key',
          },
        ],
      },
    ];

    const authFieldsOf = (authType) => (AUTH_OPTIONS.find((option) => option.value === authType) || AUTH_OPTIONS[0]).fields;
    const authTypeOf = (value) => (AUTH_OPTIONS.some((option) => option.value === value) ? value : 'none');

    const emptyConnection = (name) => ({
      type: 'elasticsearch',
      name: name || '',
      host: 'localhost',
      port: DEFAULT_PORT,
      ssl: false,
      trustServerCertificate: false,
      authType: 'basic',
      username: 'elastic',
      password: '',
      apiKey: '',
    });

    // An `id:api_key` pair, encoded as the Authorization header and the
    // JDBC driver want it.
    const encodeApiKey = (value) => {
      const key = String(value || '').trim();
      if (!key.includes(':')) return key;
      if (typeof btoa === 'function') return btoa(key);
      return typeof Buffer !== 'undefined' ? Buffer.from(key).toString('base64') : key;
    };

    // What is saved: trimmed text, the port as a number, and only the
    // secrets of the chosen sign-in.
    const normalize = (form) => {
      const authType = authTypeOf(form.authType);
      const ssl = Boolean(form.ssl);
      return {
        ...form,
        type: 'elasticsearch',
        host: String(form.host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, ''),
        port: Number(form.port) || DEFAULT_PORT,
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        authType,
        username: authType === 'basic' ? String(form.username || '').trim() : '',
        password: authType === 'basic' ? String(form.password || '') : '',
        apiKey: authType === 'apikey' ? encodeApiKey(form.apiKey) : '',
      };
    };

    // Puts the login in Studio's keystore (db-user-<name>,
    // db-password-<name>, db-token-<name>), where the Rosetta CLI reads it,
    // the way Studio's own forms do on save. A sign-in that does not use a
    // secret removes an old one.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = authTypeOf(conn.authType);
      await put(authType === 'basic' ? conn.username : '', secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'basic' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'apikey' ? conn.apiKey : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
    };

    // Set by activate: how the form asks the main half for the indices.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const ElasticsearchForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'elasticsearch' ? saved : {}),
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
              : { severity: 'error', text: 'Elasticsearch did not answer SELECT 1.' },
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

      const authType = authTypeOf(form.authType);
      const authFields = authFieldsOf(authType);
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

      // Asks the main half for the indices, aliases and data streams.
      const listIndices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('elasticsearch:list-indices', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list indices: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setStatus({
              severity: 'success',
              text: answer.items.length ? `Indices: ${answer.items.join(', ')}` : 'The cluster has no indices yet.',
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list indices: ${(error && error.message) || error}` });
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

      const reachable =
        Boolean(String(form.host || '').trim()) && authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Elasticsearch Connection',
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
            name: 'host',
            label: 'Host',
            required: true,
            helperText: 'Without https://. Elastic Cloud: the Elasticsearch endpoint of the deployment. Docker: localhost',
          }),
          renderField({ name: 'port', label: 'Port', helperText: '9200 (Elastic Cloud: 443 or 9243)' }),
          checkbox('ssl', 'Use HTTPS (Elastic Cloud, and Elasticsearch 8 by default)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          h(
            Mui.TextField,
            { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
            ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          ...authFields.map(renderField),
          h(
            Mui.Button,
            {
              key: 'list-indices',
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: listIndices,
              disabled: !ipc || listing || !reachable,
              sx: { alignSelf: 'flex-start' },
            },
            listing ? 'Listing...' : 'List indices',
          ),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the Elasticsearch REST API, with no driver to install. The SQL Editor runs Elasticsearch SQL, or a Dev Tools request such as GET /my-index/_search. There is no maintained dbt adapter for Elasticsearch, so this connection has no dbt profile.',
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
            accentColor: '#00838F',
            Form: ElasticsearchForm,
            listDetails: (conn) => `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.port || DEFAULT_PORT}`,
            // No dbt profile, so no fields to set before dbt runs (the
            // login reaches the Rosetta CLI from the keystore).
            envFields: [],
            envFieldValue: () => '',
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, encodeApiKey, AUTH_OPTIONS },
    };
  },
);
