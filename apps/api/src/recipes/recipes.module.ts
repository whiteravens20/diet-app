// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { PersonalRecipesModule } from './personal-recipes.module.js';
import { AiRecipeDraftService } from './ai-recipe-draft.service.js';
import { CarbTagsFollow } from './carb-tags-follow.js';
import { OwnRecipesService } from './own-recipes.service.js';
import { RecipeTraitsFill } from './recipe-traits-fill.js';
import { RecipesController } from './recipes.controller.js';
import { RecipesService } from './recipes.service.js';

@Module({
  imports: [AiModule, PersonalRecipesModule],
  controllers: [RecipesController],
  providers: [
    RecipesService,
    AiRecipeDraftService,
    OwnRecipesService,
    CarbTagsFollow,
    RecipeTraitsFill,
  ],
  exports: [RecipesService],
})
export class RecipesModule {}
