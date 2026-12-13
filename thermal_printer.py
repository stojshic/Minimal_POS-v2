"""
Thermal printer driver for ESC/POS WiFi printers.
Sends order tickets to kitchen and bar printers over TCP.
"""

import socket
from typing import Optional, Tuple
from config import PRINTER_CONFIG


class ESCPOSCommands:
    """ESC/POS command codes for thermal printers"""

    # Initialization
    INIT = b'\x1b\x40'  # Initialize printer

    # Text formatting
    BOLD_ON = b'\x1b\x45\x01'
    BOLD_OFF = b'\x1b\x45\x00'
    DOUBLE_HEIGHT_ON = b'\x1b\x21\x10'
    DOUBLE_WIDTH_ON = b'\x1b\x21\x20'
    DOUBLE_SIZE_ON = b'\x1b\x21\x30'  # Both double height and width
    NORMAL_SIZE = b'\x1b\x21\x00'

    # Alignment
    ALIGN_LEFT = b'\x1b\x61\x00'
    ALIGN_CENTER = b'\x1b\x61\x01'
    ALIGN_RIGHT = b'\x1b\x61\x02'

    # Line spacing
    DEFAULT_LINE_SPACING = b'\x1b\x32'

    # Paper control
    FEED_LINES = b'\x1b\x64'  # + number of lines
    CUT_PAPER = b'\x1d\x56\x00'  # Full cut
    CUT_PAPER_PARTIAL = b'\x1d\x56\x01'  # Partial cut

    # Character set (for Serbian characters)
    CHARSET_PC852 = b'\x1b\x74\x12'  # Central European


class ThermalPrinter:
    """
    WiFi thermal printer driver using ESC/POS protocol.

    Usage:
        printer = ThermalPrinter("192.168.1.100", 9100)
        success, message = printer.print_ticket(ticket_text)
    """

    def __init__(self, ip: str, port: int = 9100, width: int = 32, timeout: float = 5.0):
        """
        Initialize printer connection settings.

        Args:
            ip: Printer IP address
            port: Printer port (default 9100 for most thermal printers)
            width: Characters per line (32 for 58mm, 48 for 80mm printers)
            timeout: Socket timeout in seconds
        """
        self.ip = ip
        self.port = port
        self.width = width
        self.timeout = timeout

    def _connect(self) -> Tuple[bool, Optional[socket.socket], str]:
        """Establish TCP connection to printer."""
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(self.timeout)
            sock.connect((self.ip, self.port))
            return True, sock, "Connected"
        except socket.timeout:
            return False, None, f"Connection timeout to {self.ip}:{self.port}"
        except ConnectionRefusedError:
            return False, None, f"Connection refused by {self.ip}:{self.port}"
        except OSError as e:
            return False, None, f"Network error: {e}"

    def print_ticket(self, text: str, cut: bool = True) -> Tuple[bool, str]:
        """
        Print a ticket to the thermal printer.

        Args:
            text: The ticket text to print (plain text, will be formatted)
            cut: Whether to cut paper after printing

        Returns:
            (success, message) tuple
        """
        success, sock, message = self._connect()
        if not success:
            return False, message

        try:
            # Build the print data
            data = bytearray()

            # Initialize printer
            data.extend(ESCPOSCommands.INIT)
            data.extend(ESCPOSCommands.DEFAULT_LINE_SPACING)
            data.extend(ESCPOSCommands.CHARSET_PC852)

            # Encode and send the text
            # Try UTF-8 first, fall back to ASCII with replacements
            try:
                encoded_text = text.encode('cp852')  # Central European for Serbian
            except UnicodeEncodeError:
                # Fall back to ASCII, replacing non-ASCII chars
                encoded_text = text.encode('ascii', errors='replace')

            data.extend(encoded_text)

            # Feed some lines and cut
            if cut:
                data.extend(b'\n\n\n')  # Feed 3 lines
                data.extend(ESCPOSCommands.CUT_PAPER_PARTIAL)

            # Send to printer
            sock.sendall(bytes(data))
            sock.close()

            return True, "Ticket printed successfully"

        except socket.timeout:
            return False, "Timeout while sending data to printer"
        except OSError as e:
            return False, f"Error sending to printer: {e}"
        finally:
            try:
                sock.close()
            except:
                pass

    def print_formatted_ticket(
        self,
        header: str,
        items: list,
        footer: str = "",
        cut: bool = True
    ) -> Tuple[bool, str]:
        """
        Print a formatted ticket with header, items, and footer.

        Args:
            header: Header text (table name, time, etc.)
            items: List of dicts with 'name', 'quantity', 'notes' (optional)
            footer: Optional footer text
            cut: Whether to cut paper after printing

        Returns:
            (success, message) tuple
        """
        success, sock, message = self._connect()
        if not success:
            return False, message

        try:
            data = bytearray()

            # Initialize
            data.extend(ESCPOSCommands.INIT)
            data.extend(ESCPOSCommands.CHARSET_PC852)

            # Header - centered, bold, double size
            data.extend(ESCPOSCommands.ALIGN_CENTER)
            data.extend(ESCPOSCommands.BOLD_ON)
            data.extend(ESCPOSCommands.DOUBLE_SIZE_ON)
            data.extend(self._encode(header))
            data.extend(b'\n')
            data.extend(ESCPOSCommands.NORMAL_SIZE)
            data.extend(ESCPOSCommands.BOLD_OFF)

            # Separator
            data.extend(self._encode('=' * self.width))
            data.extend(b'\n')

            # Items - left aligned
            data.extend(ESCPOSCommands.ALIGN_LEFT)
            for item in items:
                qty = item.get('quantity', 1)
                name = item.get('name', '')
                notes = item.get('notes', '')

                # Format: "2x Pizza Margherita"
                line = f"{qty}x {name}"
                if len(line) > self.width:
                    line = line[:self.width-1] + ">"

                data.extend(ESCPOSCommands.BOLD_ON)
                data.extend(self._encode(line))
                data.extend(b'\n')
                data.extend(ESCPOSCommands.BOLD_OFF)

                # Notes indented
                if notes:
                    notes_line = f"   -> {notes}"
                    if len(notes_line) > self.width:
                        notes_line = notes_line[:self.width-1] + ">"
                    data.extend(self._encode(notes_line))
                    data.extend(b'\n')

            # Separator
            data.extend(self._encode('-' * self.width))
            data.extend(b'\n')

            # Footer
            if footer:
                data.extend(ESCPOSCommands.ALIGN_CENTER)
                data.extend(self._encode(footer))
                data.extend(b'\n')

            # Feed and cut
            if cut:
                data.extend(b'\n\n\n')
                data.extend(ESCPOSCommands.CUT_PAPER_PARTIAL)

            # Send
            sock.sendall(bytes(data))
            sock.close()

            return True, "Ticket printed successfully"

        except Exception as e:
            return False, f"Print error: {e}"
        finally:
            try:
                sock.close()
            except:
                pass

    def _encode(self, text: str) -> bytes:
        """Encode text for printer, handling Serbian characters."""
        try:
            return text.encode('cp852')
        except UnicodeEncodeError:
            # Map Serbian chars to closest ASCII equivalents
            replacements = {
                'č': 'c', 'ć': 'c', 'š': 's', 'ž': 'z', 'đ': 'd',
                'Č': 'C', 'Ć': 'C', 'Š': 'S', 'Ž': 'Z', 'Đ': 'D',
            }
            for serbian, ascii_char in replacements.items():
                text = text.replace(serbian, ascii_char)
            return text.encode('ascii', errors='replace')

    def test_connection(self) -> Tuple[bool, str]:
        """Test if printer is reachable."""
        success, sock, message = self._connect()
        if success:
            sock.close()
            return True, f"Printer at {self.ip}:{self.port} is reachable"
        return False, message


class KitchenBarPrinter:
    """
    High-level printer manager for kitchen and bar ticket printing.
    Uses configuration from config.py.
    """

    def __init__(self, config: dict = None):
        """
        Initialize with printer configuration.

        Args:
            config: Printer config dict, defaults to PRINTER_CONFIG from config.py
        """
        self.config = config or PRINTER_CONFIG

    def _get_printer(self, printer_type: str) -> Optional[ThermalPrinter]:
        """Get printer instance if enabled."""
        cfg = self.config.get(printer_type, {})
        if not cfg.get('enabled', False):
            return None
        return ThermalPrinter(
            ip=cfg.get('ip', ''),
            port=cfg.get('port', 9100),
            width=cfg.get('width', 32)
        )

    def is_enabled(self, printer_type: str) -> bool:
        """Whether the given printer (e.g. 'kitchen') is configured and enabled."""
        return bool(self.config.get(printer_type, {}).get('enabled', False))

    def get_width(self, printer_type: str) -> int:
        """Characters per line for the given printer (32 for 58mm, 48 for 80mm)."""
        return self.config.get(printer_type, {}).get('width', 32)

    def print_text(self, printer_type: str, text: str) -> Tuple[bool, str]:
        """Send already-formatted ticket text (e.g. from OrderTicketPrinter)
        as-is, instead of building a header/items/footer ticket."""
        printer = self._get_printer(printer_type)
        if not printer:
            return False, f"{printer_type} printer not configured or disabled"
        return printer.print_ticket(text)

    def print_kitchen_ticket(
        self,
        table_name: str,
        waiter_name: str,
        items: list,
        timestamp: str = None
    ) -> Tuple[bool, str]:
        """
        Print ticket to kitchen printer.

        Args:
            table_name: Name of the table
            waiter_name: Name of the waiter
            items: List of food items (dicts with name, quantity, notes)
            timestamp: Optional timestamp string

        Returns:
            (success, message) tuple
        """
        printer = self._get_printer('kitchen')
        if not printer:
            return False, "Kitchen printer not configured or disabled"

        # Filter to food items only
        food_items = [i for i in items if i.get('item_type') == 'food']
        if not food_items:
            return True, "No food items to print"

        header = f"KUHINJA\n{table_name}"
        footer = f"{waiter_name}"
        if timestamp:
            footer = f"{timestamp}\n{footer}"

        return printer.print_formatted_ticket(header, food_items, footer)

    def print_bar_ticket(
        self,
        table_name: str,
        waiter_name: str,
        items: list,
        timestamp: str = None
    ) -> Tuple[bool, str]:
        """
        Print ticket to bar printer.

        Args:
            table_name: Name of the table
            waiter_name: Name of the waiter
            items: List of drink items (dicts with name, quantity, notes)
            timestamp: Optional timestamp string

        Returns:
            (success, message) tuple
        """
        printer = self._get_printer('bar')
        if not printer:
            return False, "Bar printer not configured or disabled"

        # Filter to drink items only
        drink_items = [i for i in items if i.get('item_type') == 'drink']
        if not drink_items:
            return True, "No drink items to print"

        header = f"BAR\n{table_name}"
        footer = f"{waiter_name}"
        if timestamp:
            footer = f"{timestamp}\n{footer}"

        return printer.print_formatted_ticket(header, drink_items, footer)

    def print_order_tickets(
        self,
        table_name: str,
        waiter_name: str,
        items: list,
        timestamp: str = None
    ) -> dict:
        """
        Print tickets to both kitchen and bar as appropriate.

        Args:
            table_name: Name of the table
            waiter_name: Name of the waiter
            items: All order items
            timestamp: Optional timestamp

        Returns:
            Dict with 'kitchen' and 'bar' results
        """
        results = {}

        # Kitchen (food items)
        food_items = [i for i in items if i.get('item_type') == 'food']
        if food_items:
            success, msg = self.print_kitchen_ticket(table_name, waiter_name, items, timestamp)
            results['kitchen'] = {'success': success, 'message': msg, 'items': len(food_items)}
        else:
            results['kitchen'] = {'success': True, 'message': 'No food items', 'items': 0}

        # Bar (drink items)
        drink_items = [i for i in items if i.get('item_type') == 'drink']
        if drink_items:
            success, msg = self.print_bar_ticket(table_name, waiter_name, items, timestamp)
            results['bar'] = {'success': success, 'message': msg, 'items': len(drink_items)}
        else:
            results['bar'] = {'success': True, 'message': 'No drink items', 'items': 0}

        return results

    def test_printers(self) -> dict:
        """Test connectivity to all configured printers."""
        results = {}

        for printer_type in ['kitchen', 'bar']:
            printer = self._get_printer(printer_type)
            if printer:
                success, msg = printer.test_connection()
                results[printer_type] = {'enabled': True, 'reachable': success, 'message': msg}
            else:
                results[printer_type] = {'enabled': False, 'reachable': False, 'message': 'Not configured'}

        return results
