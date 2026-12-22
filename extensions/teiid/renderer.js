// UI half of the Teiid extension: the tile, form and icon of a Teiid
// connection. A plain script in AMD shape, written without a build step so
// the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.teiid',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'teiid',
      displayName: 'Teiid',
      aliases: ['teiid-vdb', 'teiid-odbc'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain mark (not the project's logo): a rounded square with the name.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+VGVpaWQgKGV4dGVuc2lvbiBtYXJrKTwvdGl0bGU+PHJlY3QgeD0iNCIgeT0iNCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSIxMjAiIHJ4PSIyNCIgZmlsbD0iIzVCM0U5NiIvPjxyZWN0IHg9IjI0IiB5PSIyNCIgd2lkdGg9IjgwIiBoZWlnaHQ9IjE0IiByeD0iNyIgZmlsbD0iI2ZmZmZmZiIgZmlsbC1vcGFjaXR5PSIwLjMiLz48cmVjdCB4PSIzNCIgeT0iNDQiIHdpZHRoPSI2MCIgaGVpZ2h0PSIxNCIgcng9IjciIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC41Ii8+PHRleHQgeD0iNjQiIHk9IjEwNCIgZm9udC1mYW1pbHk9IkFyaWFsLCBIZWx2ZXRpY2EsIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMzAiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiPlRFSUlEPC90ZXh0Pjwvc3ZnPgo=';

    const DEFAULT_PORT = 35432;

    const SSL_OPTIONS = [
      { value: 'disable', label: 'disable (no TLS)' },
      { value: 'require', label: 'require (encrypted, certificate not checked)' },
      { value: 'verify-ca', label: 'verify-ca (certificate checked)' },
      { value: 'verify-full', label: 'verify-full (certificate and host name checked)' },
    ];

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The Teiid server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: "35432 by default: Teiid's ODBC (PostgreSQL protocol) port, not the JDBC port 31000" },
      { name: 'database', label: 'VDB', required: true, helperText: 'The name of the virtual database (VDB) deployed on the server' },
      { name: 'vdbVersion', label: 'VDB version', helperText: 'Optional, such as 1. Empty: the newest active version' },
      { name: 'username', label: 'User', required: true, helperText: "A user of the server's security domain (application-users.properties)" },
      { name: 'password', label: 'Password', type: 'password' },
    ];

    const emptyConnection = (name) => ({
      type: 'teiid',
      host: 'localhost',
      port: DEFAULT_PORT,
      database: '',
      vdbVersion: '',
      schema: '',
      username: '',
      password: '',
      sslmode: 'disable',
      showSystem: false,
      name: name || '',
    });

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

    // What is saved: trimmed text, numbers as numbers, defaults filled in.
    const normalize = (form) => ({
      ...form,
      type: 'teiid',
      host: String(form.host || '').trim(),
      port: Number(form.port) || DEFAULT_PORT,
      database: String(form.database || '').trim(),
      vdbVersion: String(form.vdbVersion == null ? '' : form.vdbVersion).trim(),
      schema: String(form.schema || '').trim(),
      username: String(form.username || '').trim(),
      sslmode: form.sslmode || 'disable',
      showSystem: form.showSystem === true,
    });

    // Set by activate: how the form asks the main half for models.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const TeiidForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'teiid' ? saved : {}),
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
            ok === true
              ? { severity: 'success', text: 'Connected.' }
              : { severity: 'error', text: 'Teiid did not answer.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const set = (field) => (event) => {
        const { value, checked, type } = event.target;
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: type === 'checkbox' ? checked : value }));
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

      // Asks the main half for the VDB's models.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('teiid:list-models', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list models: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list models: ${(error && error.message) || error}` });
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

      const ready = SERVER_FIELDS.every((spec) => !spec.required || String(form[spec.name] || '').trim());
      const current = form.schema || '';
      const listed = choices.includes(current) || !current ? choices : [current, ...choices];
      const pickerChoices = listed.length ? ['', ...listed] : [];
      const pickerHelp = 'Optional: the Data tree shows only this model. Empty: every model of the VDB';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Teiid Connection',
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
            Mui.TextField,
            {
              key: 'sslmode',
              select: true,
              label: 'SSL mode',
              value: form.sslmode || 'disable',
              onChange: set('sslmode'),
              size: 'small',
              helperText: "disable unless the server's ODBC transport has SSL set up",
            },
            ...SSL_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          h(
            Mui.Box,
            { key: 'schema-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            pickerChoices.length
              ? h(
                  Mui.TextField,
                  {
                    key: 'schema',
                    select: true,
                    label: 'Model',
                    value: current,
                    onChange: set('schema'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                    SelectProps: { displayEmpty: true },
                    InputLabelProps: { shrink: true },
                  },
                  ...pickerChoices.map((item) =>
                    h(Mui.MenuItem, { key: item || '(all)', value: item }, item || '(every model)'),
                  ),
                )
              : h(Mui.TextField, {
                  key: 'schema',
                  label: 'Model',
                  value: current,
                  onChange: set('schema'),
                  size: 'small',
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-models',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !ready,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List models',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'showSystem',
            label: "Show Teiid's system schemas (SYS, SYSADMIN, pg_catalog) in the Data tree",
            control: h(Mui.Checkbox, { checked: form.showSystem === true, onChange: set('showSystem'), size: 'small' }),
          }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            "Studio connects on its own (the driver is inside the extension) through Teiid's ODBC port. Write Teiid SQL: tables are model.table, and the catalog is the SYS schema. This connection is for browsing and queries; it has no dbt profile.",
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

    // How a saved connection shows in lists: host:port/vdb[.version][/model].
    const listDetails = (conn) =>
      `${conn.host}:${conn.port || DEFAULT_PORT}/${conn.database || ''}${conn.vdbVersion ? `.${conn.vdbVersion}` : ''}${conn.schema ? `/${conn.schema}` : ''}`;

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
            accentColor: '#5B3E96',
            Form: TeiidForm,
            listDetails,
            // No dbt profile, so nothing for dbt to read.
            envFields: [],
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, listDetails, SERVER_FIELDS },
    };
  },
);
