const Presence = {
    sessionId: null,
    visitId: null,
    currentRoomId: '',

    makeId: function () {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
        return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    },

    init: function () {
        this.sessionId = localStorage.getItem('tlmn_presence_id') || this.makeId();
        localStorage.setItem('tlmn_presence_id', this.sessionId);
        this.visitId = sessionStorage.getItem('tlmn_visit_id') || this.makeId();
        sessionStorage.setItem('tlmn_visit_id', this.visitId);
        this.send('page_open');
        setInterval(() => this.send('heartbeat'), 60000);
        window.addEventListener('pagehide', () => this.send('page_closed', null, true));
    },

    getName: function () {
        return (document.getElementById('player-name')?.value || localStorage.getItem('tlmn_player_name') || 'Khách').trim();
    },

    setName: function (name) {
        const safeName = (name || '').trim().slice(0, 12) || 'Khách';
        localStorage.setItem('tlmn_player_name', safeName);
        this.send('name_updated');
    },

    send: function (action, roomId = null, useBeacon = false) {
        if (!this.sessionId || !TienLenConfig.presenceApiUrl) return;
        if (roomId !== null) this.currentRoomId = roomId;
        const payload = JSON.stringify({ sessionId: this.sessionId, visitId: this.visitId, name: this.getName(), action, roomId: this.currentRoomId });
        const endpoint = `${TienLenConfig.presenceApiUrl}/presence`;
        if (useBeacon && navigator.sendBeacon) {
            navigator.sendBeacon(endpoint, new Blob([payload], { type: 'application/json' }));
            return;
        }
        fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(() => {});
    }
};

document.addEventListener('DOMContentLoaded', () => Presence.init());
