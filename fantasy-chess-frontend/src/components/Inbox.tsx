import * as React from 'react';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { markNotificationAsRead, markAllNotificationsAsRead, deleteNotification } from '../lib/supabase';
import { Notification } from '../types';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, Trash2, Calendar, Trophy, Users, Play, Award, UserX, UserPlus, Repeat } from 'lucide-react';
import AppDialog, { DialogClose } from './ui/AppDialog';
import { keepIfSame } from '../lib/keepIfSame';
import { showErrorPopup } from '../lib/errorPopup';
import { leagueBlockedReason } from '../lib/leagueAccess';
import { inboxCacheKey, prefetchInbox, readView, writeInbox, type InboxCache } from '../lib/viewCache';

interface InboxProps {
  isOpen: boolean;
  onClose: () => void;
}

const Inbox: React.FC<InboxProps> = ({ isOpen, onClose }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const cachedInbox = user ? readView<InboxCache>(inboxCacheKey(user.id)) : null;
  const [notifications, setNotifications] = useState<Notification[]>(cachedInbox?.notifications ?? []);
  const [loading, setLoading] = useState(false);
  const [unreadCount, setUnreadCount] = useState(cachedInbox?.unreadCount ?? 0);

  const persistInbox = (nextNotes: Notification[], nextUnread: number) => {
    setNotifications(keepIfSame(nextNotes));
    setUnreadCount((count) => (count === nextUnread ? count : nextUnread));
    if (user) writeInbox(user.id, { notifications: nextNotes, unreadCount: nextUnread });
  };

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    const cached = readView<InboxCache>(inboxCacheKey(user.id));
    if (cached) {
      setNotifications(keepIfSame(cached.notifications));
      setUnreadCount((count) => (count === cached.unreadCount ? count : cached.unreadCount));
    }
  }, [user?.id]);

  useEffect(() => {
    if (!isOpen || !user) return;
    const cached = readView<InboxCache>(inboxCacheKey(user.id));
    if (cached?.notifications.length) {
      setNotifications(keepIfSame(cached.notifications));
      setUnreadCount((count) => (count === cached.unreadCount ? count : cached.unreadCount));
      setLoading(false);
    } else if (notifications.length === 0) {
      setLoading(true);
    }
    let cancelled = false;
    prefetchInbox(user.id, true).then((fresh) => {
      if (cancelled || !fresh) {
        if (!cancelled) setLoading(false);
        return;
      }
      setNotifications(keepIfSame(fresh.notifications));
      setUnreadCount((count) => (count === fresh.unreadCount ? count : fresh.unreadCount));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, user?.id]);

  const handleMarkAsRead = async (notificationId: string) => {
    const { success } = await markNotificationAsRead(notificationId);
    if (success) {
      const wasUnread = notifications.some(n => n.id === notificationId && !n.is_read);
      persistInbox(
        notifications.map(n => n.id === notificationId ? { ...n, is_read: true } : n),
        wasUnread ? Math.max(0, unreadCount - 1) : unreadCount,
      );
    }
  };

  const handleMarkAllAsRead = async () => {
    const { success } = await markAllNotificationsAsRead();
    if (success) {
      persistInbox(notifications.map(n => ({ ...n, is_read: true })), 0);
    }
  };

  const handleDelete = async (notificationId: string) => {
    const { success } = await deleteNotification(notificationId);
    if (success) {
      const notification = notifications.find(n => n.id === notificationId);
      persistInbox(
        notifications.filter(n => n.id !== notificationId),
        notification && !notification.is_read ? Math.max(0, unreadCount - 1) : unreadCount,
      );
    }
  };

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case 'league_start':
        return <Play className="w-5 h-5 text-green-600" />;
      case 'weekly_results':
        return <Trophy className="w-5 h-5 text-amber-600" />;
      case 'league_end':
        return <Award className="w-5 h-5 text-purple-600" />;
      case 'draft_start':
      case 'marketplace_turn':
        return <Users className="w-5 h-5 text-blue-600" />;
      case 'trade_listed':
      case 'trade_completed':
        return <Repeat className="w-5 h-5 text-emerald-700" />;
      case 'payout_processed':
        return <Trophy className="w-5 h-5 text-gold" />;
      case 'player_removed':
        return <UserX className="w-5 h-5 text-red-600" />;
      case 'league_joined':
        return <UserPlus className="w-5 h-5 text-green-600" />;
      case 'lineup_reminder':
        return <Calendar className="w-5 h-5 text-royalBlue" />;
      default:
        return <Bell className="w-5 h-5 text-gray-600" />;
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffInHours = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60));
    
    if (diffInHours < 1) {
      return 'Just now';
    } else if (diffInHours < 24) {
      return `${diffInHours}h ago`;
    } else if (diffInHours < 48) {
      return 'Yesterday';
    } else {
      return date.toLocaleDateString();
    }
  };

  const openNotification = async (notification: Notification) => {
    if (!notification.is_read) handleMarkAsRead(notification.id);
    const link = notification.data?.link;
    if (!link) return;
    const leagueId = /^\/league\/([^/?#]+)/.exec(link)?.[1];
    const blocked = leagueId && user ? await leagueBlockedReason(leagueId, user.id) : null;
    if (blocked) {
      showErrorPopup(blocked);
      return;
    }
    onClose();
    navigate(link);
  };

  return (
    <AppDialog open={isOpen} onClose={onClose} labelledBy="inbox-title" sheet className="app-dialog--inbox">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between p-6 border-b border-gray-200">
          <div className="flex items-center space-x-3">
            <Bell className="w-6 h-6 text-royalBlue" aria-hidden="true" />
            <h1 id="inbox-title" className="text-xl font-bold text-gray-900 tracking-tight">Inbox</h1>
            {unreadCount > 0 && (
              <span className="bg-red-500 text-white text-xs font-bold px-2 py-1 rounded-full">
                {unreadCount}
              </span>
            )}
          </div>
          <div className="flex items-center space-x-2">
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllAsRead}
                className="text-sm text-royalBlue hover:text-purple font-medium"
              >
                Mark all read
              </button>
            )}
            <DialogClose className="text-gray-400 hover:text-gray-600 min-h-11 min-w-11">
              ✕
            </DialogClose>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6">
          {loading && notifications.length === 0 ? (
            <div className="flex h-full min-h-[16rem] items-center justify-center">
              <div className="text-gray-500">Loading notifications...</div>
            </div>
          ) : notifications.length === 0 ? (
            <div className="flex h-full min-h-[16rem] flex-col items-center justify-center text-gray-500">
              <Bell className="w-12 h-12 mb-4 opacity-50" />
              <p>No notifications yet</p>
              <p className="text-sm">You'll see league updates here</p>
            </div>
          ) : (
            <div className="space-y-4">
              {notifications.map((notification) => (
                <div
                  key={notification.id}
                  className={`p-4 rounded-lg border transition-colors ${
                    notification.is_read 
                      ? 'bg-gray-50 border-gray-200' 
                      : 'bg-blue-50 border-blue-200'
                  }`}
                >
                  <div className="flex items-start space-x-3">
                    <div className="flex-shrink-0 mt-1">
                      {getNotificationIcon(notification.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between">
                        <button
                          type="button"
                          onClick={() => openNotification(notification)}
                          className={`flex-1 text-left ${notification.data?.link ? 'cursor-pointer' : 'cursor-default'}`}
                        >
                          <h3 className={`font-semibold text-sm ${
                            notification.is_read ? 'text-gray-700' : 'text-gray-900'
                          }`}>
                            {notification.title}
                          </h3>
                          <p className={`text-sm mt-1 ${
                            notification.is_read ? 'text-gray-600' : 'text-gray-700'
                          }`}>
                            {notification.message}
                          </p>
                          <div className="flex items-center space-x-2 mt-2">
                            <Calendar className="w-3 h-3 text-gray-400" />
                            <span className="text-xs text-gray-500">
                              {formatDate(notification.created_at)}
                            </span>
                          </div>
                        </button>
                        <div className="flex items-center space-x-1 ml-2">
                          {!notification.is_read && (
                            <button
                              onClick={() => handleMarkAsRead(notification.id)}
                              className="p-1 text-gray-400 hover:text-green-600 transition-colors min-h-11 min-w-11"
                              title="Mark as read"
                              aria-label="Mark as read"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => handleDelete(notification.id)}
                            className="p-1 text-gray-400 hover:text-red-600 transition-colors min-h-11 min-w-11"
                              title="Delete notification"
                              aria-label="Delete notification"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
    </AppDialog>
  );
};

export default Inbox; 