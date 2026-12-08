import { defineStore } from 'pinia';
import { markRaw } from 'vue';
import OpenAI from 'openai';
import { v4 as uuidv4 } from 'uuid';

import { useCredentialStore } from './credential';
import { exec, Command } from '../cmds';

type ChatRole = 'system' | 'user' | 'assistant';

interface Thought {
  text: string;
  reasoning: string;
  plan: string[];
  criticism: string;
  speak: string;
}

interface HistoryItem {
  id: string;
  role: ChatRole;
  content: string;
  stamp: Date;
}

interface Chat {
  _openai?: OpenAI;
  /**
   * If the OpenAI is thinking
   */
  thinking: boolean;
  /**
   * If the human is deciding whether to continue
   */
  deciding: boolean;
  /**
   * If the command is being executed
   */
  executing: boolean;
  currentCommandJson: string;
  history: HistoryItem[];
}

const createChatMsg = (role: ChatRole, content: string) => {
  return { role, content }
};

export const useChatStore = defineStore('chat', {
  state: (): Chat => {
    return {
      thinking: false,
      deciding: false,
      executing: false,
      currentCommandJson: '',
      history: [],
    }
  },
  getters: {
    openai(): OpenAI {
      if (!this._openai) {
        const credentialStore = useCredentialStore();
        if (credentialStore.requireOpenAICredential) {
          throw Error('OpenAI API key is not set');
        }

        this._openai = markRaw(new OpenAI({
          apiKey: credentialStore.openai,
          dangerouslyAllowBrowser: true,
          maxRetries: 0,
        }));
      }

      return this._openai as OpenAI;
    },

    lastHistoryItem(): HistoryItem | undefined {
      return this.history[this.history.length - 1];
    },

    hasHistory(): boolean {
      return this.history.length > 0;
    },

    context(state) {
      // TODO: calculate tokens and truncate if necessary
      return state.history.map((item) => {
        return createChatMsg(item.role, item.content);
      });
    },

    currentCommand(state) {
      if (state.currentCommandJson) {
        return JSON.parse(state.currentCommandJson).command as Command;
      }

      return null;
    },

    currentThought(state) {
      if (state.currentCommandJson) {
        return JSON.parse(state.currentCommandJson).thoughts as Thought;
      }

      return null;
    }
  },
  actions: {
    async chat(list?: { role: ChatRole, content: string }[]) {
      list?.forEach(({ role, content }) => {
        this.addHistoryItem({
          role,
          content: content,
          stamp: new Date(),
        })
      })

      this.thinking = true;
      try {
        const result = await this.openai.chat.completions.create({
          model: 'gpt-3.5-turbo',
          messages: this.context,
          // TODO:
          max_tokens: 1000,
        });

        if (result.choices[0].message?.['content']) {
          this.addHistoryItem({
            role: result.choices[0].message.role,
            content: result.choices[0].message.content,
            stamp: new Date(),
          })

          this.currentCommandJson = result.choices[0].message?.['content'];
        }
      } finally {
        // It's time for the user to decide once AI gives response
        this.deciding = true;
        this.thinking = false;
      }
    },

    async exec() {
      this.executing = true;

      if (!this.currentCommand) {
        return;
      }

      try {
        const result = await exec(this.currentCommand);
        this.addHistoryItem({
          role: 'system',
          content: result ? `Command returned:\n${result}` : 'Unable to execute command',
          stamp: new Date(),
        });
      } finally {
        this.executing = false;
      }
    },

    addBasicPrompt(content: string) {
      this.history.unshift({
        id: uuidv4(),
        role: 'system',
        content: content,
        stamp: new Date(),
      }, {
        id: uuidv4(),
        role: 'system',
        content: 'Permanent memory: []',
        stamp: new Date(),
      }, {
        id: uuidv4(),
        role: 'user',
        content: 'Determine which next command to use, and respond using the format specified above:',
        stamp: new Date(),
      })
    },

    addHistoryItem(item: Omit<HistoryItem, 'id'>) {
      this.history.push({
        ...item,
        id: uuidv4(),
      });
    },
    clearHistory() {
      this.history = [];
    },
  },
  persist: true,
});
