// UI half of the KingbaseES extension: the tile, form and icon of a
// KingbaseES connection. A plain script in AMD shape, written without a
// build step so the extension installs as it is.

window.rosettaStudio.define(
  'rosetta-studio.kingbase',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'kingbase',
      displayName: 'KingbaseES',
      aliases: ['kingbasees', 'kes', 'kingbase-es', 'kingbase8'],
      capabilities: { dbt: false },
      sql: { rules: { quote: 'double', folding: 'upper', limit: 'limit' } },
      lineageDialect: 'postgres',
    };

    // A plain mark (not the product's logo): initials on a rounded square.
    const icon = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMjggMTI4Ij48dGl0bGU+S2luZ2Jhc2VFUyAoZXh0ZW5zaW9uIG1hcmspPC90aXRsZT48cmVjdCB4PSI0IiB5PSI0IiB3aWR0aD0iMTIwIiBoZWlnaHQ9IjEyMCIgcng9IjI0IiBmaWxsPSIjMUY0RTlDIi8+PHJlY3QgeD0iMjQiIHk9IjkyIiB3aWR0aD0iODAiIGhlaWdodD0iOCIgcng9IjQiIGZpbGw9IiNmZmZmZmYiIGZpbGwtb3BhY2l0eT0iMC4zIi8+PHRleHQgeD0iNjQiIHk9Ijc4IiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSI0MCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZmZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+S0VTPC90ZXh0Pjwvc3ZnPgo=';

    const SSL_OPTIONS = [
      { value: 'disable', label: 'disable (no TLS)' },
      { value: 'require', label: 'require (encrypted, certificate not checked)' },
      { value: 'verify-ca', label: 'verify-ca (certificate checked)' },
      { value: 'verify-full', label: 'verify-full (certificate and host name checked)' },
    ];

    const SERVER_FIELDS = [
      { name: 'host', label: 'Host', required: true, helperText: 'The KingbaseES server. Docker: localhost' },
      { name: 'port', label: 'Port', helperText: '54321 by default' },
      { name: 'database', label: 'Database', helperText: 'TEST if empty (the database every KingbaseES server starts with)' },
      { name: 'username', label: 'User', required: true, helperText: 'SYSTEM is the superuser that initdb creates' },
      { name: 'password', label: 'Password', type: 'password', helperText: 'Set at initdb (Docker images: SYSTEM_PASSWORD)' },
    ];

    const emptyConnection = (name) => ({
      type: 'kingbase',
      host: 'localhost',
      port: 54321,
      database: 'TEST',
      schema: '',
      username: 'SYSTEM',
      password: '',
      sslmode: 'disable',
      englishMessages: true,
      onlySchema: false,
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
    const normalize = (form) => {
      const schema = String(form.schema || '').trim();
      return {
        ...form,
        type: 'kingbase',
        host: String(form.host || '').trim(),
        port: Number(form.port) || 54321,
        database: String(form.database || '').trim() || 'TEST',
        schema,
        username: String(form.username || '').trim(),
        sslmode: form.sslmode || 'disable',
        englishMessages: form.englishMessages !== false,
        onlySchema: Boolean(schema) && form.onlySchema === true,
      };
    };

    // Set by activate: how the form asks the main half for schemas.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const KingbaseForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'kingbase' ? saved : {}),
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
              : { severity: 'error', text: 'KingbaseES did not answer.' },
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

      // Asks the main half for the schemas.
      const listChoices = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('kingbase:list-schemas', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list schemas: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setChoices(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list schemas: ${(error && error.message) || error}` });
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
      const pickerHelp = 'Unqualified names look here first, then in PUBLIC. Empty: the user\'s own schema, then PUBLIC';

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'KingbaseES Connection',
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
              helperText: 'disable unless the server has ssl = on; verify-ca and verify-full need a real certificate',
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
                    label: 'Schema',
                    value: current,
                    onChange: set('schema'),
                    size: 'small',
                    sx: { flex: 1 },
                    helperText: pickerHelp,
                    SelectProps: { displayEmpty: true },
                    InputLabelProps: { shrink: true },
                  },
                  ...pickerChoices.map((item) =>
                    h(Mui.MenuItem, { key: item || '(none)', value: item }, item || "(the user's own)"),
                  ),
                )
              : h(Mui.TextField, {
                  key: 'schema',
                  label: 'Schema',
                  value: current,
                  onChange: set('schema'),
                  size: 'small',
                  sx: { flex: 1 },
                  helperText: pickerHelp,
                }),
            h(
              Mui.Button,
              {
                key: 'list-schemas',
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listChoices,
                disabled: !ipc || listing || !ready,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List schemas',
            ),
          ),
          h(Mui.FormControlLabel, {
            key: 'onlySchema',
            label: 'Show only this schema in the Data tree',
            disabled: !String(form.schema || '').trim(),
            control: h(Mui.Checkbox, { checked: form.onlySchema === true, onChange: set('onlySchema'), size: 'small' }),
          }),
          h(Mui.FormControlLabel, {
            key: 'englishMessages',
            label: 'Ask the server for English messages (needs a superuser such as SYSTEM)',
            control: h(Mui.Checkbox, {
              checked: form.englishMessages !== false,
              onChange: set('englishMessages'),
              size: 'small',
            }),
          }),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own (the driver is inside the extension). Write KingbaseES SQL: unquoted names fold to upper case and the catalog is sys_* (sys_class, sys_stat_activity). This connection is for browsing and queries; it has no dbt profile.',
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
            accentColor: '#1F4E9C',
            Form: KingbaseForm,
            listDetails: (conn) =>
              `${conn.host}:${conn.port || 54321}/${conn.database || 'TEST'}${conn.schema ? `/${conn.schema}` : ''}`,
            // No dbt profile, so nothing for dbt to read.
            envFields: [],
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection, normalize, SERVER_FIELDS },
    };
  },
);
