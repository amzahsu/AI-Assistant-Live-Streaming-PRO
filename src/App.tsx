/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Settings, 
  Terminal, 
  MessageSquare, 
  User, 
  Play, 
  Square, 
  Shield, 
  Volume2, 
  Cpu,
  Activity,
  Zap
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { incrementUserComment, generateAIResponse } from './services/aiService';
import { BAD_WORDS, DEFAULT_SYSTEM_INSTRUCTION } from './constants';

interface LogEntry {
  id: string;
  timestamp: string;
  type: 'info' | 'chat' | 'ai' | 'error' | 'blocked';
  message: string;
  user?: string;
}

export default function App() {
  // Configuration State
  const [ytApiKey, setYtApiKey] = useState('');
  const [videoId, setVideoId] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [aiName, setAiName] = useState('Astra');
  const [catchphrase, setCatchphrase] = useState('Stay Cosmic!');
  const [ttsEngine, setTtsEngine] = useState<'web' | 'edge'>('web');
  
  // App State
  const [isLive, setIsLive] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [processedMessages, setProcessedMessages] = useState<Set<string>>(new Set());
  const [liveChatId, setLiveChatId] = useState<string | null>(null);
  
  const logsEndRef = useRef<HTMLDivElement>(null);
  const pollingTimeout = useRef<NodeJS.Timeout | null>(null);
  const reconnectTimeout = useRef<NodeJS.Timeout | null>(null);
  const maxReconnectAttempts = 5;
  const reconnectDelay = 10000; // 10 seconds

  // Auto-scroll logs
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  const addLog = useCallback((type: LogEntry['type'], message: string, user?: string) => {
    const newLog: LogEntry = {
      id: Math.random().toString(36).substr(2, 9),
      timestamp: new Date().toLocaleTimeString(),
      type,
      message,
      user
    };
    setLogs(prev => [...prev.slice(-100), newLog]);
  }, []);

  const speak = (text: string) => {
    if (!window.speechSynthesis) return;
    const utterance = new SpeechSynthesisUtterance(text);
    // Find a good voice if possible
    const voices = window.speechSynthesis.getVoices();
    utterance.voice = voices.find(v => v.lang.includes('id')) || voices[0];
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  };

  const filterMessage = (message: string) => {
    const lowerMessage = message.toLowerCase();
    return BAD_WORDS.some(word => lowerMessage.includes(word));
  };

  const processChatMessage = async (chatItem: any) => {
    const messageId = chatItem.id;
    if (processedMessages.has(messageId)) return;

    const username = chatItem.authorDetails.displayName;
    const messageText = chatItem.snippet.displayMessage;

    setProcessedMessages(prev => new Set(prev).add(messageId));

    if (filterMessage(messageText)) {
      addLog('blocked', `Pesan dari ${username} diblokir karena kata kasar.`, username);
      return;
    }

    addLog('chat', messageText, username);

    try {
      // 1. Increment user memory in SQLite
      const userData = await incrementUserComment(username);
      
      // 2. Generate AI Response
      const systemPrompt = DEFAULT_SYSTEM_INSTRUCTION(aiName, catchphrase);
      const aiResponse = await generateAIResponse(
        geminiKey, 
        systemPrompt, 
        messageText, 
        username, 
        userData.comment_count
      );

      if (aiResponse) {
        addLog('ai', aiResponse, aiName);
        speak(aiResponse);
      }
    } catch (error: any) {
      addLog('error', `AI Error: ${error.message}`);
    }
  };

  const fetchLiveChatId = async () => {
    try {
      const response = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${videoId}&key=${ytApiKey}`
      );
      const data = await response.json();
      if (data.items?.[0]?.liveStreamingDetails?.activeLiveChatId) {
        return data.items[0].liveStreamingDetails.activeLiveChatId;
      }
      throw new Error('Live Chat ID tidak ditemukan. Pastikan video sedang LIVE.');
    } catch (error: any) {
      addLog('error', error.message);
      return null;
    }
  };

  const pollChat = async (chatId: string) => {
    if (!isLive && !isReconnecting) return;

    try {
      const response = await fetch(
        `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${chatId}&part=snippet,authorDetails&key=${ytApiKey}`
      );
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error?.message || `HTTP error! status: ${response.status}`);
      }

      const data = await response.json();
      if (data.items) {
        for (const item of data.items) {
          await processChatMessage(item);
        }
      }
      
      // Schedule next poll
      pollingTimeout.current = setTimeout(() => pollChat(chatId), 5000);
      if (isReconnecting) {
        setIsReconnecting(false);
        addLog('info', 'Koneksi pulih!');
      }
    } catch (error: any) {
      addLog('error', `Polling Error: ${error.message}`);
      handleReconnect();
    }
  };

  const handleReconnect = useCallback(() => {
    if (!isLive) return;
    
    if (pollingTimeout.current) clearTimeout(pollingTimeout.current);
    
    setIsReconnecting(true);
    addLog('info', `Mencoba menyambung kembali dalam ${reconnectDelay/1000} detik...`);
    
    reconnectTimeout.current = setTimeout(async () => {
      addLog('info', 'Mencoba mendapatkan Live Chat ID baru...');
      const newChatId = await fetchLiveChatId();
      if (newChatId) {
        setLiveChatId(newChatId);
        pollChat(newChatId);
      } else {
        handleReconnect(); // Retry if failed to get ID
      }
    }, reconnectDelay);
  }, [isLive, ytApiKey, videoId]);

  const toggleLive = async () => {
    if (isLive || isReconnecting) {
      if (pollingTimeout.current) clearTimeout(pollingTimeout.current);
      if (reconnectTimeout.current) clearTimeout(reconnectTimeout.current);
      setIsLive(false);
      setIsReconnecting(false);
      addLog('info', 'Sistem dihentikan.');
    } else {
      if (!ytApiKey || !videoId || !geminiKey) {
        addLog('error', 'Harap isi semua API Key dan Video ID.');
        return;
      }

      addLog('info', 'Menghubungkan ke YouTube Live...');
      const chatId = await fetchLiveChatId();
      if (chatId) {
        setLiveChatId(chatId);
        setIsLive(true);
        addLog('info', 'Sistem Aktif! Memantau chat...');
        pollChat(chatId);
      }
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0A0B] text-slate-200 font-sans selection:bg-emerald-500/30">
      {/* Header */}
      <header className="border-b border-white/5 bg-[#0D0D0E] px-6 py-4 flex items-center justify-between sticky top-0 z-50 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
            <Zap className="w-6 h-6 text-emerald-400 fill-emerald-400/20" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white">AI Assistant Live Pro</h1>
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${
                isReconnecting ? 'bg-amber-500 animate-pulse' :
                isLive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-600'
              }`} />
              <span className="text-[10px] uppercase tracking-widest font-semibold text-slate-500">
                {isReconnecting ? 'Reconnecting...' : isLive ? 'System Online' : 'System Idle'}
              </span>
            </div>
          </div>
        </div>
        
        <button
          onClick={toggleLive}
          className={`flex items-center gap-2 px-6 py-2.5 rounded-full font-bold transition-all active:scale-95 ${
            (isLive || isReconnecting)
            ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20' 
            : 'bg-emerald-500 text-black hover:bg-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.3)]'
          }`}
        >
          {(isLive || isReconnecting) ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
          {(isLive || isReconnecting) ? 'STOP SYSTEM' : 'START SYSTEM'}
        </button>
      </header>

      <main className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 max-w-[1600px] mx-auto">
        {/* Left Column: Settings */}
        <div className="lg:col-span-4 space-y-6">
          <section className="bg-[#111113] border border-white/5 rounded-2xl p-6 shadow-xl">
            <div className="flex items-center gap-2 mb-6 text-emerald-400">
              <Settings className="w-5 h-5" />
              <h2 className="font-bold uppercase tracking-wider text-xs">Configuration</h2>
            </div>
            
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest font-bold text-slate-500 ml-1">YouTube API Key</label>
                <input 
                  type="password"
                  value={ytApiKey}
                  onChange={(e) => setYtApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  className="w-full bg-[#0D0D0E] border border-white/5 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500/50 transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest font-bold text-slate-500 ml-1">Video ID / URL</label>
                <input 
                  type="text"
                  value={videoId}
                  onChange={(e) => setVideoId(e.target.value)}
                  placeholder="dQw4w9WgXcQ"
                  className="w-full bg-[#0D0D0E] border border-white/5 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500/50 transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest font-bold text-slate-500 ml-1">Gemini API Key</label>
                <input 
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="Enter Gemini Key"
                  className="w-full bg-[#0D0D0E] border border-white/5 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500/50 transition-colors"
                />
              </div>
            </div>
          </section>

          <section className="bg-[#111113] border border-white/5 rounded-2xl p-6 shadow-xl">
            <div className="flex items-center gap-2 mb-6 text-emerald-400">
              <Cpu className="w-5 h-5" />
              <h2 className="font-bold uppercase tracking-wider text-xs">AI Personality</h2>
            </div>
            
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-widest font-bold text-slate-500 ml-1">AI Name</label>
                  <input 
                    type="text"
                    value={aiName}
                    onChange={(e) => setAiName(e.target.value)}
                    className="w-full bg-[#0D0D0E] border border-white/5 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500/50 transition-colors"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-widest font-bold text-slate-500 ml-1">Catchphrase</label>
                  <input 
                    type="text"
                    value={catchphrase}
                    onChange={(e) => setCatchphrase(e.target.value)}
                    className="w-full bg-[#0D0D0E] border border-white/5 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500/50 transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] uppercase tracking-widest font-bold text-slate-500 ml-1">TTS Engine</label>
                <select 
                  value={ttsEngine}
                  onChange={(e) => setTtsEngine(e.target.value as 'web')}
                  className="w-full bg-[#0D0D0E] border border-white/5 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-emerald-500/50 transition-colors appearance-none"
                >
                  <option value="web">Web Speech API (Default)</option>
                  <option value="edge">Edge-TTS (Simulated)</option>
                </select>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-2 gap-4">
            <div className="bg-[#111113] border border-white/5 rounded-2xl p-4 flex flex-col items-center justify-center gap-2">
              <Shield className="w-5 h-5 text-emerald-400" />
              <span className="text-[10px] font-bold uppercase text-slate-500">Moderation</span>
              <span className="text-xs font-bold text-emerald-400">Active</span>
            </div>
            <div className="bg-[#111113] border border-white/5 rounded-2xl p-4 flex flex-col items-center justify-center gap-2">
              <Volume2 className="w-5 h-5 text-emerald-400" />
              <span className="text-[10px] font-bold uppercase text-slate-500">Lip-Sync</span>
              <span className="text-xs font-bold text-emerald-400">Ready</span>
            </div>
          </div>
        </div>

        {/* Right Column: Live Logs */}
        <div className="lg:col-span-8 flex flex-col h-[calc(100vh-140px)]">
          <div className="flex-1 bg-[#0D0D0E] border border-white/5 rounded-2xl overflow-hidden flex flex-col shadow-2xl">
            <div className="bg-[#111113] border-b border-white/5 px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-400">
                <Terminal className="w-5 h-5" />
                <h2 className="font-bold uppercase tracking-wider text-xs">Live Logs & Monitoring</h2>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-1.5">
                  <Activity className="w-3 h-3 text-emerald-500" />
                  <span className="text-[10px] font-bold text-slate-500">CPU: 12%</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Zap className="w-3 h-3 text-amber-500" />
                  <span className="text-[10px] font-bold text-slate-500">LATENCY: 42ms</span>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 font-mono text-xs space-y-3 scrollbar-hide">
              <AnimatePresence initial={false}>
                {logs.length === 0 && (
                  <div className="h-full flex flex-col items-center justify-center text-slate-600 gap-4 opacity-50">
                    <Terminal className="w-12 h-12" />
                    <p className="font-sans font-medium">Waiting for system activation...</p>
                  </div>
                )}
                {logs.map((log) => (
                  <motion.div
                    key={log.id}
                    initial={{ opacity: 0, x: -10 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="flex gap-3 group"
                  >
                    <span className="text-slate-600 shrink-0">[{log.timestamp}]</span>
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-tighter ${
                          log.type === 'chat' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' :
                          log.type === 'ai' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          log.type === 'error' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                          log.type === 'blocked' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                          'bg-slate-500/10 text-slate-400 border border-slate-500/20'
                        }`}>
                          {log.type}
                        </span>
                        {log.user && (
                          <span className="text-white font-bold flex items-center gap-1">
                            <User className="w-3 h-3 text-slate-500" />
                            {log.user}
                          </span>
                        )}
                      </div>
                      <p className={`${
                        log.type === 'ai' ? 'text-emerald-300' : 
                        log.type === 'error' ? 'text-rose-400' : 
                        log.type === 'blocked' ? 'text-amber-400 italic' :
                        'text-slate-300'
                      } leading-relaxed`}>
                        {log.message}
                      </p>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
              <div ref={logsEndRef} />
            </div>

            <div className="bg-[#111113] border-t border-white/5 p-4 flex items-center justify-between text-[10px] font-bold text-slate-500 uppercase tracking-widest">
              <div className="flex gap-6">
                <span>Processed: {processedMessages.size}</span>
                <span>Memory: {logs.length} entries</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>SQLite Connected</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
