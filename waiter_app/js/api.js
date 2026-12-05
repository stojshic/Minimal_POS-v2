/**
 * API client for waiter app
 */

const API = {
    // Base URL - change this to your server IP
    baseUrl: '', // Empty = same origin, or set to 'http://192.168.x.x:8000'

    token: null,

    /**
     * Initialize API with stored token
     */
    init() {
        this.token = localStorage.getItem('waiter_token');
        // Auto-detect API URL if not set
        if (!this.baseUrl) {
            // Use current origin for same-server deployment
            // Or detect from URL parameter ?api=http://...
            const params = new URLSearchParams(window.location.search);
            this.baseUrl = params.get('api') || '';
        }
    },

    /**
     * Make API request
     */
    async request(endpoint, options = {}) {
        const url = this.baseUrl + endpoint;

        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };

        if (this.token) {
            headers['Authorization'] = `Bearer ${this.token}`;
        }

        try {
            const response = await fetch(url, {
                ...options,
                headers
            });

            const data = await response.json();

            if (response.status === 401) {
                // Token expired - clear and redirect to login
                this.logout();
                throw new Error('Sesija istekla. Prijavite se ponovo.');
            }

            if (!response.ok) {
                throw new Error(data.detail || data.message || 'Greska na serveru');
            }

            return data;
        } catch (error) {
            if (error.name === 'TypeError') {
                throw new Error('Nema konekcije sa serverom');
            }
            throw error;
        }
    },

    /**
     * Login
     */
    async login(username, password) {
        const data = await this.request('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password })
        });

        if (data.success && data.token) {
            this.token = data.token;
            localStorage.setItem('waiter_token', data.token);
            localStorage.setItem('waiter_user', JSON.stringify(data.user));
        }

        return data;
    },

    /**
     * Logout
     */
    logout() {
        this.token = null;
        localStorage.removeItem('waiter_token');
        localStorage.removeItem('waiter_user');
    },

    /**
     * Check if logged in
     */
    isLoggedIn() {
        return !!this.token;
    },

    /**
     * Get current user info
     */
    getUser() {
        const user = localStorage.getItem('waiter_user');
        return user ? JSON.parse(user) : null;
    },

    /**
     * Get all tables with status
     */
    async getTables() {
        return this.request('/api/tables');
    },

    /**
     * Get the floor-plan grid dimensions (same one set up on the PC)
     */
    async getGrid() {
        return this.request('/api/restaurant/grid');
    },

    /**
     * Open a table (start session)
     */
    async openTable(tableId) {
        return this.request(`/api/tables/${tableId}/open`, {
            method: 'POST'
        });
    },

    /**
     * Close a table (payment)
     */
    async closeTable(tableId, paymentType) {
        return this.request(`/api/tables/${tableId}/close`, {
            method: 'POST',
            body: JSON.stringify({ payment_type: paymentType })
        });
    },

    /**
     * Get orders for a table
     */
    async getTableOrders(tableId) {
        return this.request(`/api/tables/${tableId}/orders`);
    },

    /**
     * Get menu categories
     */
    async getCategories() {
        return this.request('/api/menu/categories');
    },

    /**
     * Get items in a category
     */
    async getCategoryItems(categoryId) {
        return this.request(`/api/menu/items/${categoryId}`);
    },

    /**
     * Fuzzy-search items by name across all categories
     */
    async searchMenuItems(query) {
        return this.request(`/api/menu/search?q=${encodeURIComponent(query)}`);
    },

    /**
     * Add item to table order
     */
    async addOrder(tableId, itemId, quantity = 1, notes = '') {
        return this.request(`/api/tables/${tableId}/orders`, {
            method: 'POST',
            body: JSON.stringify({ item_id: itemId, quantity, notes })
        });
    },

    /**
     * Remove an order
     */
    async removeOrder(orderId) {
        return this.request(`/api/orders/${orderId}`, {
            method: 'DELETE'
        });
    },

    /**
     * Update order quantity
     */
    async updateOrderQuantity(orderId, quantity) {
        return this.request(`/api/orders/${orderId}/quantity`, {
            method: 'PUT',
            body: JSON.stringify({ quantity })
        });
    },

    /**
     * Send orders to kitchen/bar
     */
    async sendToKitchen(tableId) {
        return this.request(`/api/tables/${tableId}/send-to-kitchen`, {
            method: 'POST'
        });
    },

    /**
     * Get printer status
     */
    async getPrinterStatus() {
        return this.request('/api/printers/status');
    },

    /**
     * Health check
     */
    async healthCheck() {
        return this.request('/api/health');
    }
};

// Initialize on load
API.init();
