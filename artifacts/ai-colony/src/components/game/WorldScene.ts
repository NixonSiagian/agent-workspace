import Phaser from 'phaser';
import { useColonyStore } from '../../store/colony';

const TILE_SIZE = 32;

const ROOMS = [
  { id: 'command', name: 'Command Center', x: 1, y: 1, w: 8, h: 6, floor: 0x0a192f, wall: 0x00d4ff },
  { id: 'research', name: 'Research Lab', x: 11, y: 1, w: 8, h: 6, floor: 0x2d1b4e, wall: 0xff00ff },
  { id: 'developer', name: 'Developer Room', x: 21, y: 1, w: 8, h: 6, floor: 0x064e3b, wall: 0x39ff14 },
  { id: 'debug', name: 'Debug Terminal', x: 1, y: 9, w: 8, h: 6, floor: 0x450a0a, wall: 0xff4500 },
  { id: 'deploy', name: 'Deploy Bay', x: 11, y: 9, w: 8, h: 6, floor: 0x1e293b, wall: 0xffd700 },
  { id: 'server', name: 'Server Room', x: 21, y: 9, w: 8, h: 6, floor: 0x0f172a, wall: 0x1e90ff },
  { id: 'memory', name: 'Memory Vault', x: 1, y: 17, w: 8, h: 6, floor: 0x1e1b4b, wall: 0x8a2be2 },
  { id: 'meeting', name: 'Meeting Room', x: 11, y: 17, w: 8, h: 6, floor: 0x134e4a, wall: 0x008080 },
  { id: 'monitoring', name: 'Monitoring Center', x: 21, y: 17, w: 8, h: 6, floor: 0x1c1917, wall: 0xff0000 },
  { id: 'energy', name: 'Energy Core', x: 31, y: 9, w: 6, h: 6, floor: 0x000000, wall: 0xffffff },
];

const STATE_EMOJIS: Record<string, string> = {
  coding: '💻',
  researching: '🔍',
  debugging: '🐛',
  deploying: '🚀',
  sleeping: '💤',
  discussing: '🗣️',
  planning: '📋',
  walking: '🚶',
  idle: '⚡',
};

class AgentSprite {
  id: string;
  circle: Phaser.GameObjects.Arc;
  nameText: Phaser.GameObjects.Text;
  emojiText: Phaser.GameObjects.Text;
  targetX: number;
  targetY: number;

  constructor(scene: Phaser.Scene, agent: any) {
    this.id = agent.id;
    this.targetX = agent.posX * TILE_SIZE + TILE_SIZE / 2;
    this.targetY = agent.posY * TILE_SIZE + TILE_SIZE / 2;

    const color = parseInt(agent.color.replace('#', '0x')) || 0xffffff;

    this.circle = scene.add.circle(this.targetX, this.targetY, 12, color);
    this.circle.setStrokeStyle(2, 0xffffff);
    
    this.circle.setInteractive({ cursor: 'pointer' });
    this.circle.on('pointerdown', () => {
      useColonyStore.getState().setSelectedAgent(this.id);
    });

    this.nameText = scene.add.text(this.targetX, this.targetY - 20, agent.name, {
      fontSize: '10px',
      color: '#ffffff',
      backgroundColor: '#000000aa',
      padding: { x: 2, y: 2 }
    }).setOrigin(0.5);

    const emoji = STATE_EMOJIS[agent.state] || '⚡';
    this.emojiText = scene.add.text(this.targetX, this.targetY - 35, emoji, {
      fontSize: '14px'
    }).setOrigin(0.5);
  }

  update(agent: any) {
    this.targetX = agent.posX * TILE_SIZE + TILE_SIZE / 2;
    this.targetY = agent.posY * TILE_SIZE + TILE_SIZE / 2;
    
    this.circle.x += (this.targetX - this.circle.x) * 0.1;
    this.circle.y += (this.targetY - this.circle.y) * 0.1;

    this.nameText.x = this.circle.x;
    this.nameText.y = this.circle.y - 20;

    const emoji = STATE_EMOJIS[agent.state] || '⚡';
    this.emojiText.setText(emoji);
    this.emojiText.x = this.circle.x;
    this.emojiText.y = this.circle.y - 35;

    if (useColonyStore.getState().selectedAgentId === this.id) {
      this.circle.setStrokeStyle(3, 0xffd700);
    } else {
      this.circle.setStrokeStyle(2, 0xffffff);
    }
  }

  destroy() {
    this.circle.destroy();
    this.nameText.destroy();
    this.emojiText.destroy();
  }
}

export class WorldScene extends Phaser.Scene {
  private agentSprites: Map<string, AgentSprite> = new Map();
  private graphics!: Phaser.GameObjects.Graphics;

  constructor() {
    super({ key: 'WorldScene' });
  }

  create() {
    this.graphics = this.add.graphics();
    this.drawRooms();

    // Setup camera
    this.cameras.main.setBackgroundColor('#080c14');
    this.cameras.main.setBounds(0, 0, 40 * TILE_SIZE, 25 * TILE_SIZE);
    this.cameras.main.setZoom(1);

    // Mouse drag
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (pointer.isDown && !pointer.button) {
        this.cameras.main.scrollX -= (pointer.x - pointer.prevPosition.x) / this.cameras.main.zoom;
        this.cameras.main.scrollY -= (pointer.y - pointer.prevPosition.y) / this.cameras.main.zoom;
      }
    });

    // Zoom
    this.input.on('wheel', (pointer: any, gameObjects: any, deltaX: number, deltaY: number, deltaZ: number) => {
      let zoom = this.cameras.main.zoom;
      zoom -= deltaY * 0.001;
      zoom = Phaser.Math.Clamp(zoom, 0.5, 2);
      this.cameras.main.setZoom(zoom);
    });
  }

  drawRooms() {
    ROOMS.forEach(room => {
      const rx = room.x * TILE_SIZE;
      const ry = room.y * TILE_SIZE;
      const rw = room.w * TILE_SIZE;
      const rh = room.h * TILE_SIZE;

      // Floor
      this.graphics.fillStyle(room.floor, 1);
      this.graphics.fillRect(rx, ry, rw, rh);

      // Walls
      this.graphics.lineStyle(2, room.wall, 0.8);
      this.graphics.strokeRect(rx, ry, rw, rh);

      // Label
      this.add.text(rx + 5, ry + 5, room.name, {
        fontSize: '12px',
        color: '#' + room.wall.toString(16).padStart(6, '0'),
        fontFamily: 'monospace'
      });

      // Simple desks
      this.graphics.fillStyle(0x000000, 0.5);
      this.graphics.fillRect(rx + TILE_SIZE*2, ry + TILE_SIZE*2, TILE_SIZE, TILE_SIZE);
      this.graphics.fillRect(rx + TILE_SIZE*5, ry + TILE_SIZE*2, TILE_SIZE, TILE_SIZE);
    });
  }

  update() {
    const agents = useColonyStore.getState().agents;
    
    // Create new sprites
    agents.forEach(agent => {
      if (!this.agentSprites.has(agent.id)) {
        this.agentSprites.set(agent.id, new AgentSprite(this, agent));
      }
    });

    // Update existing
    this.agentSprites.forEach((sprite, id) => {
      const agentData = agents.find(a => a.id === id);
      if (agentData) {
        sprite.update(agentData);
      } else {
        sprite.destroy();
        this.agentSprites.delete(id);
      }
    });
  }
}
