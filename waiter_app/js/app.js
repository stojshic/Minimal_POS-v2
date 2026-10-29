/**
 * Waiter App - Main Application Logic
 */

/**
 * Escape text before interpolating it into innerHTML, so free-text fields
 * like order notes can't inject markup/scripts.
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text ?? '';
    return div.innerHTML;
}

const App = {
    // Current state
    currentScreen: 'login',
    currentTable: null,
    currentCategory: null,
    categories: [],
    menuItems: [],
    orders: [],
    pendingItem: null, // For notes modal

    /**
     * Initialize the app
     */
    init() {
        // Check if already logged in
        if (API.isLoggedIn()) {
            this.showScreen('tables');
            this.loadTables();
        }

        this.bindEvents();
    },

    /**
     * Bind all event handlers
     */
    bindEvents() {
        // Login form
        document.getElementById('login-form').addEventListener('submit', (e) => {
            e.preventDefault();
            this.handleLogin();
        });

        // Logout
        document.getElementById('logout-btn').addEventListener('click', () => {
            this.handleLogout();
        });

        // Back to tables
        document.getElementById('back-to-tables').addEventListener('click', () => {
            this.showScreen('tables');
            this.loadTables();
        });

        // Send to kitchen
        document.getElementById('send-to-kitchen-btn').addEventListener('click', () => {
            this.sendToKitchen();
        });

        // Close table
        document.getElementById('close-table-btn').addEventListener('click', () => {
            this.showPaymentModal();
        });

        // Notes modal
        document.getElementById('notes-cancel').addEventListener('click', () => {
            this.hideNotesModal();
        });

        document.getElementById('notes-confirm').addEventListener('click', () => {
            this.confirmAddItem();
        });

        document.getElementById('item-notes').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.confirmAddItem();
            }
        });

        // Payment modal
        document.getElementById('pay-cash').addEventListener('click', () => {
            this.closeTable('cash');
        });

        document.getElementById('pay-card').addEventListener('click', () => {
            this.closeTable('card');
        });

        document.getElementById('payment-cancel').addEventListener('click', () => {
            this.hidePaymentModal();
        });
    },

    /**
     * Show a screen
     */
    showScreen(screenName) {
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        document.getElementById(`${screenName}-screen`).classList.add('active');
        this.currentScreen = screenName;
    },

    /**
     * Handle login
     */
    async handleLogin() {
        const username = document.getElementById('username').value;
        const password = document.getElementById('password').value;
        const remember = document.getElementById('remember').checked;

        this.showLoading();

        try {
            const result = await API.login(username, password);

            if (result.success) {
                if (remember) {
                    localStorage.setItem('waiter_remember', username);
                }
                this.showScreen('tables');
                this.loadTables();
                this.showToast('Dobrodosli, ' + result.user.username, 'success');
            } else {
                document.getElementById('login-error').textContent = result.message;
            }
        } catch (error) {
            document.getElementById('login-error').textContent = error.message;
        } finally {
            this.hideLoading();
        }
    },

    /**
     * Handle logout
     */
    handleLogout() {
        API.logout();
        this.showScreen('login');
        document.getElementById('login-form').reset();
        document.getElementById('login-error').textContent = '';
    },

    /**
     * Load and display tables
     */
    async loadTables() {
        this.showLoading();

        try {
            const tables = await API.getTables();
            const user = API.getUser();
            const grid = document.getElementById('tables-grid');

            grid.innerHTML = tables.map(table => {
                let statusClass = 'free';
                let statusText = 'Slobodan';

                if (table.occupied) {
                    statusClass = table.waiter_id === user?.id ? 'mine' : 'occupied';
                    statusText = table.waiter_id === user?.id ? 'Moj sto' : 'Zauzet';
                }

                return `
                    <div class="table-card ${statusClass}" data-id="${table.id}">
                        <div class="table-name">${table.name}</div>
                        <div class="table-status">${statusText}</div>
                        ${table.total > 0 ? `<div class="table-total">${this.formatPrice(table.total)}</div>` : ''}
                    </div>
                `;
            }).join('');

            // Bind click events
            grid.querySelectorAll('.table-card').forEach(card => {
                card.addEventListener('click', () => {
                    const tableId = parseInt(card.dataset.id);
                    this.selectTable(tableId);
                });
            });

        } catch (error) {
            this.showToast(error.message, 'error');
        } finally {
            this.hideLoading();
        }
    },

    /**
     * Select a table and open order screen
     */
    async selectTable(tableId) {
        this.showLoading();

        try {
            // Open table if not already open
            const openResult = await API.openTable(tableId);

            // Get table info from the list
            const tables = await API.getTables();
            this.currentTable = tables.find(t => t.id === tableId);

            if (!this.currentTable) {
                throw new Error('Sto nije pronadjen');
            }

            // Update header
            document.getElementById('table-name').textContent = this.currentTable.name;

            // Load categories and orders
            await this.loadCategories();
            await this.loadTableOrders();

            this.showScreen('order');

        } catch (error) {
            this.showToast(error.message, 'error');
        } finally {
            this.hideLoading();
        }
    },

    /**
     * Load menu categories
     */
    async loadCategories() {
        try {
            this.categories = await API.getCategories();

            const tabs = document.getElementById('categories-tabs');
            tabs.innerHTML = this.categories.map((cat, index) => `
                <button class="category-tab ${index === 0 ? 'active' : ''}" data-id="${cat.id}">
                    ${cat.icon} ${cat.name}
                </button>
            `).join('');

            // Bind click events
            tabs.querySelectorAll('.category-tab').forEach(tab => {
                tab.addEventListener('click', () => {
                    tabs.querySelectorAll('.category-tab').forEach(t => t.classList.remove('active'));
                    tab.classList.add('active');
                    this.loadCategoryItems(parseInt(tab.dataset.id));
                });
            });

            // Load first category items
            if (this.categories.length > 0) {
                this.loadCategoryItems(this.categories[0].id);
            }

        } catch (error) {
            this.showToast(error.message, 'error');
        }
    },

    /**
     * Load items for a category
     */
    async loadCategoryItems(categoryId) {
        try {
            this.currentCategory = categoryId;
            this.menuItems = await API.getCategoryItems(categoryId);

            const container = document.getElementById('menu-items');

            if (this.menuItems.length === 0) {
                container.innerHTML = '<div class="empty-state">Nema artikala u ovoj kategoriji</div>';
                return;
            }

            container.innerHTML = this.menuItems.map(item => `
                <div class="menu-item" data-id="${item.id}">
                    <div>
                        <div class="item-name">${item.item}</div>
                        <div class="item-type">${this.getItemTypeLabel(item.item_type)}</div>
                    </div>
                    <div class="item-price">${this.formatPrice(item.price)}</div>
                </div>
            `).join('');

            // Bind click events
            container.querySelectorAll('.menu-item').forEach(itemEl => {
                itemEl.addEventListener('click', () => {
                    const itemId = parseInt(itemEl.dataset.id);
                    const item = this.menuItems.find(i => i.id === itemId);
                    this.showNotesModal(item);
                });
            });

        } catch (error) {
            this.showToast(error.message, 'error');
        }
    },

    /**
     * Load orders for current table
     */
    async loadTableOrders() {
        if (!this.currentTable) return;

        try {
            const data = await API.getTableOrders(this.currentTable.id);
            this.orders = data.orders || [];

            this.renderOrders();
            this.updateTotals(data.total || 0);

        } catch (error) {
            this.showToast(error.message, 'error');
        }
    },

    /**
     * Render current orders
     */
    renderOrders() {
        const container = document.getElementById('order-items');

        if (this.orders.length === 0) {
            container.innerHTML = '<div class="empty-state">Nema porudzbina</div>';
            return;
        }

        container.innerHTML = this.orders.map(order => `
            <div class="order-item" data-id="${order.id}">
                <div class="item-info">
                    <span class="item-qty">${order.quantity}x</span>
                    <span>${escapeHtml(order.item_name)}</span>
                    ${order.notes ? `<div class="item-notes">${escapeHtml(order.notes)}</div>` : ''}
                </div>
                <span class="item-total">${this.formatPrice(order.total_price)}</span>
                <button class="remove-btn" data-id="${order.id}">&times;</button>
            </div>
        `).join('');

        // Bind remove buttons
        container.querySelectorAll('.remove-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.removeOrder(parseInt(btn.dataset.id));
            });
        });
    },

    /**
     * Update totals display
     */
    updateTotals(total) {
        document.getElementById('table-total').textContent = this.formatPrice(total);
        document.getElementById('order-total').textContent = this.formatPrice(total);
        document.getElementById('payment-total').textContent = `Ukupno: ${this.formatPrice(total)}`;
    },

    /**
     * Show notes modal before adding item
     */
    showNotesModal(item) {
        this.pendingItem = item;
        document.getElementById('item-notes').value = '';
        document.getElementById('notes-modal').classList.add('active');
        document.getElementById('item-notes').focus();
    },

    /**
     * Hide notes modal
     */
    hideNotesModal() {
        this.pendingItem = null;
        document.getElementById('notes-modal').classList.remove('active');
    },

    /**
     * Confirm adding item with notes
     */
    async confirmAddItem() {
        if (!this.pendingItem || !this.currentTable) return;

        const notes = document.getElementById('item-notes').value.trim();
        this.hideNotesModal();

        await this.addOrder(this.pendingItem.id, 1, notes);
    },

    /**
     * Add order to table
     */
    async addOrder(itemId, quantity = 1, notes = '') {
        if (!this.currentTable) return;

        try {
            const result = await API.addOrder(this.currentTable.id, itemId, quantity, notes);

            if (result.success) {
                await this.loadTableOrders();
                this.showToast(result.message, 'success');
            } else {
                this.showToast(result.message, 'error');
            }
        } catch (error) {
            this.showToast(error.message, 'error');
        }
    },

    /**
     * Remove order
     */
    async removeOrder(orderId) {
        try {
            const result = await API.removeOrder(orderId);

            if (result.success) {
                await this.loadTableOrders();
                this.showToast(result.message, 'success');
            } else {
                this.showToast(result.message, 'error');
            }
        } catch (error) {
            this.showToast(error.message, 'error');
        }
    },

    /**
     * Send orders to kitchen
     */
    async sendToKitchen() {
        if (!this.currentTable || this.orders.length === 0) {
            this.showToast('Nema porudzbina za slanje', 'error');
            return;
        }

        this.showLoading();

        try {
            const result = await API.sendToKitchen(this.currentTable.id);

            if (result.success) {
                this.showToast('Poslato u kuhinju!', 'success');
            } else {
                this.showToast(result.message, 'error');
            }
        } catch (error) {
            this.showToast(error.message, 'error');
        } finally {
            this.hideLoading();
        }
    },

    /**
     * Show payment modal
     */
    showPaymentModal() {
        if (!this.currentTable || this.orders.length === 0) {
            this.showToast('Nema porudzbina za naplatu', 'error');
            return;
        }

        document.getElementById('payment-modal').classList.add('active');
    },

    /**
     * Hide payment modal
     */
    hidePaymentModal() {
        document.getElementById('payment-modal').classList.remove('active');
    },

    /**
     * Close table with payment
     */
    async closeTable(paymentType) {
        if (!this.currentTable) return;

        this.hidePaymentModal();
        this.showLoading();

        try {
            const result = await API.closeTable(this.currentTable.id, paymentType);

            if (result.success) {
                this.showToast(result.message, 'success');
                this.showScreen('tables');
                this.loadTables();
            } else {
                this.showToast(result.message, 'error');
            }
        } catch (error) {
            this.showToast(error.message, 'error');
        } finally {
            this.hideLoading();
        }
    },

    /**
     * Format price for display
     */
    formatPrice(amount) {
        return Math.round(amount).toLocaleString('sr-RS') + ' RSD';
    },

    /**
     * Get human-readable item type
     */
    getItemTypeLabel(type) {
        const labels = {
            'food': 'Hrana',
            'drink': 'Pice',
            'other': 'Ostalo'
        };
        return labels[type] || type;
    },

    /**
     * Show toast notification
     */
    showToast(message, type = '') {
        const toast = document.getElementById('toast');
        toast.textContent = message;
        toast.className = 'toast show ' + type;

        setTimeout(() => {
            toast.classList.remove('show');
        }, 3000);
    },

    /**
     * Show loading overlay
     */
    showLoading() {
        document.getElementById('loading').classList.add('active');
    },

    /**
     * Hide loading overlay
     */
    hideLoading() {
        document.getElementById('loading').classList.remove('active');
    }
};

// Start the app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    App.init();
});
