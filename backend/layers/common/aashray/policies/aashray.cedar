permit (principal in Aashray::Role::"coordinator", action, resource);

permit (principal in Aashray::Role::"volunteer",
        action in [Aashray::Action::"claimBundle", Aashray::Action::"listMatches"], resource);

permit (principal in Aashray::Role::"volunteer",
        action in [Aashray::Action::"pickupClaim", Aashray::Action::"deliverClaim",
                   Aashray::Action::"releaseClaim"], resource)
when { resource has volunteer && resource.volunteer == principal };

permit (principal in Aashray::Role::"shelter",
        action in [Aashray::Action::"createRequest", Aashray::Action::"updateRequest"], resource)
when { resource has shelter_id && principal has shelter_id &&
       resource.shelter_id == principal.shelter_id };

permit (principal in Aashray::Role::"volunteer",
        action == Aashray::Action::"viewInventory", resource);

permit (principal in Aashray::Role::"shelter",
        action == Aashray::Action::"viewInventory", resource);
