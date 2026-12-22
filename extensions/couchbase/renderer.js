// UI half of the Couchbase extension: the tile, form and icon of a
// Couchbase connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.couchbase',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js. There is no dbt adapter for Couchbase
    // Server, so the connection has no dbt profile.
    const descriptor = {
      type: 'couchbase',
      displayName: 'Couchbase',
      aliases: ['couchbase-server', 'n1ql', 'sqlpp'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'backtick', folding: 'none', limit: 'limit' } },
      lineageDialect: 'generic',
    };

    const PORTS = { plain: { management: 8091, query: 8093 }, tls: { management: 18091, query: 18093 } };

    // A neutral database mark drawn for this extension (assets/logo.svg).
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPkNvdWNoYmFzZTwvdGl0bGU+PHJlY3Qgd2lkdGg9IjI0IiBoZWlnaHQ9IjI0IiByeD0iNSIgZmlsbD0iI0M2MjgyOCIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0ZGRkZGRiIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSI+PHBhdGggZD0iTTcgNC41aDEwTTcgNy41aDEwTTcgMTAuNWg2Ii8+PC9nPjx0ZXh0IHg9IjEyIiB5PSIxOS41IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI5IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjRkZGRkZGIj5DQjwvdGV4dD48L3N2Zz4K';

    const emptyConnection = (name) => ({
      type: 'couchbase',
      name: name || '',
      host: 'localhost',
      ssl: false,
      trustServerCertificate: false,
      managementPort: PORTS.plain.management,
      queryPort: PORTS.plain.query,
      username: 'Administrator',
      password: '',
      bucket: '',
      scope: '',
      requestPlus: true,
    });

    const portOr = (value, fallback) => {
      const port = Number(value);
      return Number.isInteger(port) && port > 0 ? port : fallback;
    };

    // What is saved: trimmed text, the ports as numbers (the TLS ones by
    // default when TLS is on).
    const normalize = (form) => {
      const ssl = Boolean(form.ssl);
      const ports = ssl ? PORTS.tls : PORTS.plain;
      const bucket = String(form.bucket || '').trim();
      return {
        ...form,
        type: 'couchbase',
        host: String(form.host || '')
          .trim()
          .replace(/^(https?|couchbases?):\/\//i, '')
          .replace(/[/?].*$/, '')
          .replace(/:\d+$/, ''),
        ssl,
        trustServerCertificate: Boolean(ssl && form.trustServerCertificate),
        managementPort: portOr(form.managementPort, ports.management),
        queryPort: portOr(form.queryPort, ports.query),
        username: String(form.username || '').trim(),
        password: String(form.password || ''),
        bucket,
        scope: bucket ? String(form.scope || '').trim() : '',
        requestPlus: form.requestPlus !== false,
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

    // Set by activate: how the form asks the main half for buckets and scopes.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const CouchbaseForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'couchbase' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [buckets, setBuckets] = React.useState([]);
      const [scopes, setScopes] = React.useState([]);
      const [listing, setListing] = React.useState(null);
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
              : { severity: 'error', text: 'The Query service did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: value };
          if (field === 'bucket' && value !== previous.bucket) next.scope = '';
          return next;
        });
      };
      const set = (field) => (event) => change(field, event.target.value);
      const toggle = (field) => (event) => {
        const { checked } = event.target;
        setStatus(null);
        setForm((previous) => {
          const next = { ...previous, [field]: checked };
          if (field === 'ssl') {
            // Move the ports along with TLS, unless they were changed.
            const from = checked ? PORTS.plain : PORTS.tls;
            const to = checked ? PORTS.tls : PORTS.plain;
            if (Number(previous.managementPort) === from.management) next.managementPort = to.management;
            if (Number(previous.queryPort) === from.query) next.queryPort = to.query;
            if (!checked) next.trustServerCertificate = false;
          }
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

      // Asks the main half for the buckets, or the scopes of the bucket.
      const list = async (what) => {
        if (!ipc) return;
        setListing(what);
        setStatus(null);
        try {
          const answer = await ipc.invoke(`couchbase:list-${what}`, toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list ${what}: ${(answer && answer.error) || 'no answer'}` });
          } else {
            (what === 'buckets' ? setBuckets : setScopes)(answer.items);
            setStatus({
              severity: answer.items.length ? 'success' : 'info',
              text: answer.items.length ? `Found ${what}: ${answer.items.join(', ')}` : `No ${what} found`,
            });
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list ${what}: ${(error && error.message) || error}` });
        } finally {
          setListing(null);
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

      // A free-text field with the server's names to pick from, and the
      // button that lists them.
      const picker = (name, label, options, what, helperText, enabled) =>
        h(
          Mui.Box,
          { key: `${name}-row`, sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
          h(Mui.Autocomplete, {
            freeSolo: true,
            options,
            inputValue: form[name] == null ? '' : String(form[name]),
            onInputChange: (_event, value) => change(name, value || ''),
            sx: { flex: 1 },
            renderInput: (params) => h(Mui.TextField, { ...params, label, size: 'small', helperText }),
          }),
          h(
            Mui.Button,
            {
              key: `list-${what}`,
              type: 'button',
              size: 'small',
              variant: 'outlined',
              onClick: () => list(what),
              disabled: !ipc || Boolean(listing) || !enabled,
              sx: { mt: 0.5, whiteSpace: 'nowrap' },
            },
            listing === what ? 'Listing...' : `List ${what}`,
          ),
        );

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Couchbase Connection',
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
            helperText: 'A node of the cluster that runs the Query service, without http://. Docker: localhost',
          }),
          checkbox('ssl', 'Use TLS (ports 18091 and 18093)', toggle('ssl')),
          form.ssl && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)', toggle('trustServerCertificate')),
          h(
            Mui.Box,
            { key: 'ports', sx: { display: 'flex', gap: 2 } },
            renderField({ name: 'queryPort', label: 'Query port', helperText: 'SQL++ runs here (8093, TLS 18093)' }),
            renderField({ name: 'managementPort', label: 'Management port', helperText: 'Buckets for the Data tree (8091, TLS 18091)' }),
          ),
          renderField({ name: 'username', label: 'User', required: true, helperText: 'A cluster user, for example Administrator or one with query roles' }),
          renderField({ name: 'password', label: 'Password', type: 'password' }),
          picker('bucket', 'Bucket (optional)', buckets, 'buckets', 'With a bucket, collections can be named alone in queries, and the Data tree shows only it', reachable),
          form.bucket &&
            picker('scope', 'Scope (optional)', scopes, 'scopes', 'Default: _default', reachable && Boolean(String(form.bucket || '').trim())),
          checkbox('requestPlus', 'Queries see writes made just before (scan consistency request_plus)', toggle('requestPlus')),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects over the Couchbase REST APIs, with no SDK to install. The SQL Editor and notebooks run SQL++ (N1QL) through the Query service; the Data tree shows buckets, scopes and collections, with fields inferred from a sample of documents. There is no dbt adapter for Couchbase Server, so this connection has no dbt profile.',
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

    const listDetails = (conn) => {
      const where = `${conn.ssl ? 'https' : 'http'}://${conn.host}:${conn.queryPort || (conn.ssl ? PORTS.tls.query : PORTS.plain.query)}`;
      if (!conn.bucket) return where;
      return `${where} · ${conn.bucket}${conn.scope ? `.${conn.scope}` : ''}`;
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
            accentColor: '#C62828',
            Form: CouchbaseForm,
            listDetails,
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
      internals: { storeLogin, emptyConnection, normalize, listDetails, CouchbaseForm },
    };
  },
);
