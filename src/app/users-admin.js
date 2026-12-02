// Staff accounts, roles & org-hierarchy administration UI (settings -> users).
// Extracted from src/app.js during Phase 5 Wave 2 modularization.

export function createUsersAdmin(ctx) {
  const $ = ctx.$;
  const esc = ctx.esc;

  async function render() {
    const box = $('usersList');
    if (!box) return;
    const [profileResult, orgResult] = await Promise.all([
      ctx.db().from('profiles').select('id,full_name,role,active').order('full_name'),
      ctx.db().from('employee_org').select('profile_id,manager_id,job_title')
    ]);
    if (profileResult.error || orgResult.error) {
      box.innerHTML = '<div class="err">' + esc((profileResult.error || orgResult.error).message) + '</div>';
      return;
    }
    const profilesList = profileResult.data || [];
    ctx.setProfiles(profilesList);
    const orgByProfile = new Map((orgResult.data || []).map(x => [x.profile_id, x]));
    box.innerHTML = '';
    if (!profilesList.length) {
      box.innerHTML = '<div class="empty">Учётных записей пока нет.</div>';
      return;
    }
    const roleLabel = { admin: 'админ', logist: 'логист', engineer: 'инженер' };
    profilesList.forEach(p => {
      const org = orgByProfile.get(p.id) || {};
      const d = document.createElement('div');
      d.className = 'eqitem urow staff-row';
      const managerOptions = profilesList
        .filter(m => m.id !== p.id && m.active)
        .map(m => '<option value="' + m.id + '">' + esc(m.full_name || roleLabel[m.role] || 'Сотрудник') + '</option>')
        .join('');
      const inactiveManager = org.manager_id && !profilesList.some(m => m.id === org.manager_id && m.active)
        ? '<option value="' + org.manager_id + '" selected disabled>Текущий руководитель неактивен</option>'
        : '';
      d.innerHTML = '<label class="staff-field"><span>Сотрудник' + (p.active ? '' : ' · неактивен') + '</span><input type="text" value="' + esc(p.full_name || '') + '" data-un="' + p.id + '" placeholder="Имя" autocomplete="off"></label>'
        + '<label class="staff-field"><span>Должность</span><input type="text" value="' + esc(org.job_title || '') + '" data-title="' + p.id + '" maxlength="120" placeholder="Например, старший инженер"></label>'
        + '<label class="staff-field"><span>Прямой руководитель</span><select data-manager="' + p.id + '"><option value="">Без руководителя</option>' + inactiveManager + managerOptions + '</select></label>'
        + '<label class="staff-field"><span>Роль в приложении</span><select data-ur="' + p.id + '"><option value="admin">админ</option><option value="logist">логист</option><option value="engineer">инженер</option></select></label>'
        + '<div class="staff-save"><button class="btn sm" data-us="' + p.id + '">Сохранить</button></div>';
      const fields = d.innerHTML;
      d.classList.add('workspace-person-row');
      d.innerHTML = '<div class="workspace-person-summary"><div class="workspace-person-avatar" aria-hidden="true">' + esc(ctx.initials(p.full_name)) + '</div><div><strong>' + esc(p.full_name || 'Сотрудник') + '</strong><p class="hint">' + esc(org.job_title || 'Должность не указана') + '</p></div><span class="design-status">' + esc(roleLabel[p.role] || p.role) + '</span></div><details class="workspace-person-editor"><summary data-user-edit="' + p.id + '">Изменить доступ и профиль</summary><div class="staff-form">' + fields + '</div></details>';
      box.appendChild(d);
      d.querySelector('[data-ur]').value = p.role;
      d.querySelector('[data-manager]').value = org.manager_id || '';
    });
    box.querySelectorAll('[data-us]').forEach(b => {
      b.onclick = async () => {
        const id = b.dataset.us;
        const row = b.closest('.staff-row');
        const name = row.querySelector('[data-un]').value.trim();
        const r = row.querySelector('[data-ur]').value;
        const title = row.querySelector('[data-title]').value.trim();
        const manager = row.querySelector('[data-manager]').value || null;
        if (!name) {
          ctx.notify('Укажи имя сотрудника', 'warn');
          row.querySelector('[data-un]').focus();
          return;
        }
        b.disabled = true;
        const { error } = await ctx.db().rpc('employee_org_save', { p_profile: id, p_full_name: name, p_role: r, p_job_title: title, p_manager: manager });
        b.disabled = false;
        if (error) {
          ctx.notify(error.message, 'err');
          return;
        }
        const profile = ctx.profiles().find(x => x.id === id);
        if (profile) {
          profile.full_name = name;
          profile.role = r;
        }
        orgByProfile.set(id, { profile_id: id, manager_id: manager, job_title: title });
        delete row.dataset.dirty;
        b.textContent = 'Сохранено';
        setTimeout(() => { if (b.isConnected) b.textContent = 'Сохранить'; }, 1200);
        if (id === ctx.userId()) ctx.onSelfRoleChanged(r);
      };
    });
  }

  return { render };
}
