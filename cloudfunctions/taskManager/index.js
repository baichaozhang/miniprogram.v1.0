const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;

  switch (action) {
    case 'listTasks': {
      const teamsRes = await db
        .collection('teams')
        .where({ 'members.id': OPENID })
        .get();
      const teamIds = teamsRes.data.map((t) => t._id);

      const tasksRes = await db
        .collection('tasks')
        .where(
          _.or([
            { scope: 'personal', creatorId: OPENID },
            { scope: 'team', teamId: _.in(teamIds) }
          ])
        )
        .limit(200)
        .get();

      return {
        tasks: tasksRes.data.map((t) => ({ ...t, id: t._id })),
        teams: teamsRes.data.map((t) => ({ ...t, id: t._id }))
      };
    }

    case 'getTask': {
      const taskRes = await db.collection('tasks').doc(payload.id).get();
      const teamsRes = await db.collection('teams').where({ 'members.id': OPENID }).get();
      return {
        task: taskRes.data ? { ...taskRes.data, id: taskRes.data._id } : null,
        teams: teamsRes.data.map((t) => ({ ...t, id: t._id }))
      };
    }

    case 'saveTask': {
      const now = Date.now();
      if (payload.id) {
        await db.collection('tasks').doc(payload.id).update({
          data: {
            title: payload.title,
            description: payload.description || '',
            scope: payload.scope,
            teamId: payload.teamId || '',
            assigneeId: payload.assigneeId || OPENID,
            priority: payload.priority,
            dueAt: payload.dueAt,
            remindMinutes: payload.remindMinutes,
            overdueRemind: payload.overdueRemind,
            reminded: false,
            overdueNotified: false,
            updatedAt: now
          }
        });
        return { id: payload.id };
      }

      const addRes = await db.collection('tasks').add({
        data: {
          title: payload.title,
          description: payload.description || '',
          scope: payload.scope || 'personal',
          teamId: payload.teamId || '',
          assigneeId: payload.assigneeId || OPENID,
          creatorId: OPENID,
          priority: payload.priority || 'medium',
          status: 'todo',
          dueAt: payload.dueAt,
          remindMinutes: payload.remindMinutes !== undefined ? payload.remindMinutes : 30,
          overdueRemind: payload.overdueRemind !== undefined ? payload.overdueRemind : true,
          reminded: false,
          overdueNotified: false,
          comments: [],
          createdAt: now,
          updatedAt: now
        }
      });
      return { id: addRes._id };
    }

    case 'updateStatus': {
      await db.collection('tasks').doc(payload.id).update({
        data: {
          status: payload.status,
          updatedAt: Date.now()
        }
      });
      return { ok: true };
    }

    case 'addComment': {
      await db.collection('tasks').doc(payload.id).update({
        data: {
          comments: _.push({
            id: `c_${Date.now()}`,
            authorName: payload.authorName || '成员',
            content: payload.content,
            createdAt: Date.now()
          }),
          updatedAt: Date.now()
        }
      });
      return { ok: true };
    }

    case 'deleteTask': {
      await db.collection('tasks').doc(payload.id).remove();
      return { ok: true };
    }

    case 'listTeams': {
      const teamsRes = await db.collection('teams').where({ 'members.id': OPENID }).get();
      const teamIds = teamsRes.data.map((t) => t._id);
      const tasksRes = await db
        .collection('tasks')
        .where({ scope: 'team', teamId: _.in(teamIds) })
        .get();
      return {
        teams: teamsRes.data.map((t) => ({ ...t, id: t._id })),
        tasks: tasksRes.data.map((t) => ({ ...t, id: t._id }))
      };
    }

    case 'createTeam': {
      const now = Date.now();
      const inviteCode = `TM${String(now).slice(-4)}`;
      const res = await db.collection('teams').add({
        data: {
          name: payload.name,
          description: payload.description || '',
          inviteCode,
          createdAt: now,
          members: [
            { id: OPENID, name: '创建者', role: 'admin', roleLabel: '管理员', avatarText: '管' }
          ]
        }
      });
      return { id: res._id, inviteCode };
    }

    case 'joinTeam': {
      const code = (payload.inviteCode || '').trim().toUpperCase();
      const found = await db.collection('teams').where({ inviteCode: code }).get();
      if (!found.data.length) throw new Error('邀请码无效');
      const team = found.data[0];
      await db.collection('teams').doc(team._id).update({
        data: {
          members: _.push({
            id: OPENID,
            name: '新成员',
            role: 'member',
            roleLabel: '成员',
            avatarText: '员'
          })
        }
      });
      return { id: team._id };
    }

    default:
      throw new Error(`Unknown action: ${action}`);
  }
};
