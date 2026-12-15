// UI half of the Dremio extension: the tile, form and icon of a Dremio
// Software or Dremio Cloud connection. A plain script in AMD shape, written
// without a build step so the extension installs as it is.

window.rosettaStudio.define(
  'dbt-studio.dremio',
  ['react', '@mui/material', 'react-router-dom', '@rosetta/studio-api'],
  (React, Mui, Router, studio) => {
    const h = React.createElement;

    // The same facts as in main.js.
    const descriptor = {
      type: 'dremio',
      displayName: 'Dremio',
      capabilities: { dbt: true },
      sql: { rules: { quote: 'double', folding: 'none', limit: 'limit' } },
      lineageDialect: 'dremio',
    };

    // Dremio's logo (the narwhal), cut from the Dremio logo in Apache
    // Superset's set of database logos (github.com/apache/superset), at 256 px.
    const icon = 'data:image/png;base64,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';

    const DEFAULT_PORT = 9047;
    const CLOUD_HOST = 'api.dremio.cloud';

    const EDITION_OPTIONS = [
      { value: 'software', label: 'Dremio Software', defaults: { host: 'localhost', port: DEFAULT_PORT, https: false } },
      { value: 'cloud', label: 'Dremio Cloud', defaults: { host: CLOUD_HOST, port: 443, https: true, authType: 'token' } },
    ];

    const AUTH_OPTIONS = [
      { value: 'password', label: 'User name and password' },
      { value: 'token', label: 'Personal access token' },
    ];

    const authFieldsOf = (authType) =>
      authType === 'token'
        ? [
            { name: 'token', label: 'Personal access token', type: 'password', required: true },
            {
              name: 'username',
              label: 'User',
              helperText: 'Optional: your Dremio user name, for dbt views in your home space (@user)',
            },
          ]
        : [
            { name: 'username', label: 'User', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
          ];

    const ADVANCED_FIELDS = [
      {
        name: 'flightPort',
        label: 'Arrow Flight port',
        helperText: 'For the Rosetta CLI (Arrow Flight SQL JDBC), 32010 by default',
      },
      {
        name: 'schemaFilter',
        label: 'Spaces and sources shown in the Data tree',
        helperText: 'Optional: names separated by commas (their folders are included). Empty shows everything.',
      },
    ];

    const emptyConnection = (name) => ({
      type: 'dremio',
      name: name || '',
      edition: 'software',
      host: 'localhost',
      port: DEFAULT_PORT,
      https: false,
      trustServerCertificate: false,
      authType: 'password',
      username: '',
      password: '',
      token: '',
      projectId: '',
      context: '',
      objectStorageSource: '$scratch',
      objectStoragePath: '',
      dremioSpace: '@user',
      dremioSpaceFolder: '',
      flightPort: 32010,
      schemaFilter: '',
    });

    // Puts the login and the env fields where Studio reads them before a dbt
    // or Rosetta command runs (its keystore: db-user-<name>,
    // db-password-<name>, db-token-<name>, db-<field>-<name>), the way
    // Studio's own forms do on save. Secrets of the other sign-in are
    // removed, so an old password is not handed to dbt after a switch to a
    // token. dbname and schema are the space and folder dbt builds views in.
    const storeLogin = async (secure, conn) => {
      if (!secure) return;
      const name = conn.name;
      const put = async (value, set, remove) => {
        const text = value == null ? '' : String(value);
        if (text && set) await set(text, name);
        else if (!text && remove) await remove(name);
      };
      const authType = conn.edition === 'cloud' ? 'token' : conn.authType || 'password';
      await put(conn.username, secure.setDatabaseUsername, secure.deleteDatabaseUsername);
      await put(authType === 'password' ? conn.password : '', secure.setDatabasePassword, secure.deleteDatabasePassword);
      await put(authType === 'token' ? conn.token : '', secure.setDatabaseToken, secure.deleteDatabaseToken);
      if (secure.setConnectionField) {
        const fields = { dbname: conn.dremioSpace, schema: conn.dremioSpaceFolder };
        for (const field of Object.keys(fields)) {
          const value = fields[field] == null ? '' : String(fields[field]);
          if (value) await secure.setConnectionField(field, value, name);
          else if (secure.deleteConnectionField) await secure.deleteConnectionField(field, name);
        }
      }
    };

    // Set by activate: how the form asks the main half for spaces and
    // sources.
    let ipc = null;

    // The add / edit form. It gets the same props as Studio's own forms:
    // `connection` when editing, `duplicateFrom` when copying, `onCancel`.
    const DremioForm = ({ onCancel, connection, duplicateFrom, suggestedName }) => {
      const navigate = Router.useNavigate();
      const saved = (connection || duplicateFrom || {}).connection;
      const [form, setForm] = React.useState(() => ({
        ...emptyConnection(suggestedName),
        ...(saved && saved.type === 'dremio' ? saved : {}),
        // A copy starts without a name.
        name: connection ? connection.connection.name : suggestedName || '',
      }));
      const [status, setStatus] = React.useState(null);
      const [showAdvanced, setShowAdvanced] = React.useState(false);
      const [containers, setContainers] = React.useState([]);
      const [listing, setListing] = React.useState(false);
      const [isStoring, setIsStoring] = React.useState(false);

      // Studio's keystore, where dbt reads the login. Missing on Studio
      // builds without it.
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
              : { severity: 'error', text: 'Dremio did not answer SELECT 1.' },
          ),
        onError: (error) => setStatus({ severity: 'error', text: `Test failed: ${(error && error.message) || error}` }),
      });

      const change = (field, value) => {
        setStatus(null);
        setForm((previous) => ({ ...previous, [field]: value }));
      };
      const set = (field) => (event) => {
        const { type: inputType, checked, value } = event.target;
        change(field, inputType === 'checkbox' ? checked : value);
      };

      const edition = form.edition === 'cloud' ? 'cloud' : 'software';
      const isCloud = edition === 'cloud';
      const authType = isCloud ? 'token' : form.authType === 'token' ? 'token' : 'password';
      const authFields = authFieldsOf(authType);
      const httpsOn = isCloud || form.https === true;

      const pickEdition = (event) => {
        const option = EDITION_OPTIONS.find((candidate) => candidate.value === event.target.value) || EDITION_OPTIONS[0];
        setStatus(null);
        setForm((previous) => ({ ...previous, edition: option.value, ...option.defaults }));
      };

      const toSave = () => ({
        ...form,
        type: 'dremio',
        edition,
        authType,
        https: httpsOn,
        host: String(form.host || '').trim() || (isCloud ? CLOUD_HOST : ''),
        port: Number(form.port) || (isCloud ? 443 : DEFAULT_PORT),
        trustServerCertificate: Boolean(httpsOn && form.trustServerCertificate),
        username: String(form.username || '').trim(),
        projectId: isCloud ? String(form.projectId || '').trim() : '',
        context: String(form.context || '').trim(),
        objectStorageSource: String(form.objectStorageSource || '').trim(),
        objectStoragePath: String(form.objectStoragePath || '').trim(),
        dremioSpace: String(form.dremioSpace || '').trim(),
        dremioSpaceFolder: String(form.dremioSpaceFolder || '').trim(),
        flightPort: Number(form.flightPort) || 32010,
        // Only the secrets of the chosen sign-in are kept.
        ...(authType === 'password' ? {} : { password: '' }),
        ...(authType === 'token' ? {} : { token: '' }),
      });

      const save = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (!nameCheck.isValid) {
          setStatus({ severity: 'error', text: nameCheck.message });
          return;
        }
        const toStore = toSave();
        // Put the login where Studio reads it before a dbt or Rosetta
        // command, as Studio's own forms do on save.
        setIsStoring(true);
        try {
          await storeLogin(secure, toStore);
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not store the login for dbt: ${(error && error.message) || error}` });
          return;
        } finally {
          setIsStoring(false);
        }
        if (connection) update({ connection: { id: connection.id, connection: toStore } });
        else create({ connection: toStore });
      };

      // Asks the main half for the spaces, sources and home spaces.
      const listContainers = async () => {
        if (!ipc) return;
        setListing(true);
        setStatus(null);
        try {
          const answer = await ipc.invoke('dremio:list-containers', toSave());
          if (!answer || !answer.ok) {
            setStatus({ severity: 'error', text: `Could not list spaces and sources: ${(answer && answer.error) || 'no answer'}` });
          } else {
            setContainers(answer.items);
          }
        } catch (error) {
          setStatus({ severity: 'error', text: `Could not list spaces and sources: ${(error && error.message) || error}` });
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

      const checkbox = (name, label) =>
        h(Mui.FormControlLabel, {
          key: name,
          label,
          control: h(Mui.Checkbox, { checked: Boolean(form[name]), onChange: set(name), size: 'small' }),
        });

      // A text field that also offers what the server listed.
      const choice = (name, label, kinds, helperText) =>
        h(Mui.Autocomplete, {
          key: name,
          freeSolo: true,
          options: containers.filter((item) => kinds.includes(item.kind)).map((item) => item.name),
          inputValue: form[name] == null ? '' : String(form[name]),
          onInputChange: (_event, value) => change(name, value || ''),
          renderInput: (params) => h(Mui.TextField, { ...params, label, size: 'small', helperText }),
        });

      const reachable =
        Boolean(String(form.host || '').trim() || isCloud) &&
        (!isCloud || Boolean(String(form.projectId || '').trim())) &&
        authFields.every((spec) => !spec.required || String(form[spec.name] || '').trim());

      return h(
        Mui.Box,
        { sx: { width: '100%', p: 3 } },
        h(studio.ConnectionHeader, {
          title: 'Dremio Connection',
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
          h(
            Mui.TextField,
            { key: 'edition', select: true, label: 'Dremio', value: edition, onChange: pickEdition, size: 'small' },
            ...EDITION_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
          ),
          isCloud
            ? renderField({
                name: 'host',
                label: 'API host',
                required: true,
                helperText: 'api.dremio.cloud (US) or api.eu.dremio.cloud (Europe)',
              })
            : renderField({ name: 'host', label: 'Host', required: true, helperText: 'Without http://' }),
          !isCloud && renderField({ name: 'port', label: 'Port', helperText: 'The REST API and web UI port, 9047 by default' }),
          isCloud &&
            renderField({
              name: 'projectId',
              label: 'Project ID',
              required: true,
              helperText: 'Project Settings > General in Dremio Cloud',
            }),
          !isCloud && checkbox('https', 'Use HTTPS'),
          httpsOn && checkbox('trustServerCertificate', 'Trust the server certificate (self-signed, not checked)'),
          !isCloud &&
            h(
              Mui.TextField,
              { key: 'authType', select: true, label: 'Sign in with', value: authType, onChange: set('authType'), size: 'small' },
              ...AUTH_OPTIONS.map((option) => h(Mui.MenuItem, { key: option.value, value: option.value }, option.label)),
            ),
          ...authFields.map(renderField),
          h(
            Mui.Box,
            { key: 'context-row', sx: { display: 'flex', gap: 1, alignItems: 'flex-start' } },
            h(
              Mui.Box,
              { sx: { flex: 1 } },
              choice(
                'context',
                'Default context',
                ['space', 'source', 'home', 'folder'],
                'Optional: the space, source or folder unqualified names are looked up in (demo, "my source".folder)',
              ),
            ),
            h(
              Mui.Button,
              {
                type: 'button',
                size: 'small',
                variant: 'outlined',
                onClick: listContainers,
                disabled: !ipc || listing || !reachable,
                sx: { mt: 0.5, whiteSpace: 'nowrap' },
              },
              listing ? 'Listing...' : 'List spaces and sources',
            ),
          ),
          h(Mui.Typography, { key: 'dbt-title', variant: 'subtitle2', sx: { mt: 1 } }, 'Where dbt builds models'),
          choice('objectStorageSource', 'Object storage source (tables)', ['source'], '$scratch by default; a writable source (S3, NAS, Iceberg catalog)'),
          renderField({
            name: 'objectStoragePath',
            label: 'Object storage path',
            helperText: 'Optional: folder in that source, dotted (empty: the source itself)',
          }),
          choice('dremioSpace', 'Space (views)', ['space', 'home'], '@user (your home space) by default'),
          renderField({
            name: 'dremioSpaceFolder',
            label: 'Space folder',
            helperText: 'Optional: folder in that space, dotted (empty: the space itself)',
          }),
          h(
            Mui.Button,
            {
              key: 'advanced-toggle',
              type: 'button',
              size: 'small',
              onClick: () => setShowAdvanced((open) => !open),
              sx: { alignSelf: 'flex-start' },
            },
            showAdvanced ? 'Hide advanced settings' : 'Advanced settings',
          ),
          ...(showAdvanced ? ADVANCED_FIELDS.map(renderField) : []),
          h(
            Mui.Alert,
            { key: 'driver-note', severity: 'info' },
            'Studio connects on its own over the REST API. dbt also needs the dbt-dremio adapter (Settings > dbt Core).',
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
            accentColor: '#31B48D',
            Form: DremioForm,
            listDetails: (conn) =>
              conn.edition === 'cloud'
                ? `Dremio Cloud ${conn.projectId || ''}${conn.context ? ` / ${conn.context}` : ''}`
                : `${conn.host}:${conn.port || DEFAULT_PORT}${conn.context ? ` / ${conn.context}` : ''}`,
            // Set as db-<field>-<connection name> before dbt and Rosetta
            // run (the user name, password and token come from the keystore).
            envFields: ['dbname', 'schema'],
            envFieldValue: (conn, field) => {
              if (field === 'dbname') return String(conn.dremioSpace || '');
              if (field === 'schema') return String(conn.dremioSpaceFolder || '');
              return '';
            },
          },
        });
      },
      deactivate() {
        ipc = null;
      },
      // For the tests.
      internals: { storeLogin, emptyConnection },
    };
  },
);
